import { nativeGoalSchema } from './conversation/workflow/native-goal.js'
import { routinePolicySchema, routineMonitorSchema } from './automation/routine-policy.js'
import { workflowSchema } from './conversation/workflow/workflows.js'
import { taskIsWorking } from './tasks/task-working.js'
import { providerRetrySchema } from './conversation/workflow/provider-retry.js'
import { messageSourceSchema } from './tasks/message-source.js'
import { usageAccountSchema, planLimitSchema } from './conversation/workflow/plan-limits.js'
export { usageAccountSchema } from './conversation/workflow/plan-limits.js'
import {
  threadParentSchema,
  threadWatchSummarySchema,
  threadWatchCountsSchema,
} from './tasks/thread-watches.js'
import { githubTriggerSchema, mcpEventTriggerSchema } from './automation/triggers.js'
import { pipelineWaitSchema } from './automation/pipeline-wait.js'
import { pullStackSummarySchema } from './scm/pulls/pull-stack.js'
import { filePreviewMetadataSchema } from './scm/repositories/file-previews.js'
import { mutableArray, mutableStruct, strictStruct } from './shared/schema.js'
import { minValue, maxValue, refine, urlSchema, isoDateTime } from './shared/schema.js'
import { subagentSchema } from './conversation/workflow/subagents.js'
import { agentSecretReferencesSchema } from './tasks/secret-references.js'
import { botSchema } from './tasks/bots.js'
import { captainSchema, directorClaimSchema } from './tasks/captain-schema.js'
import { spendPauseSchema } from './tasks/spend-limit.js'
import { taskDecisionDeckPauseSchema } from './tasks/decision-deck.js'
import { threadGroupedParentSchema } from './tasks/thread-groups.js'
import { sideConversationsSchema } from './tasks/side-conversations.js'
import { taskStatusCheckpointSchema } from './tasks/task-checkpoints.js'
import { maxThreadActions, threadActionSchema } from './tasks/thread-actions.js'
import { agentTodosSchema } from './conversation/workflow/agent-interactions.js'
import { jiraBindingSchema, jiraSourceSchema, jiraIssueLinkSchema } from './scm/forges/jira.js'
import { taskWorkItemSchema } from './scm/work/work-task.js'
import { resourceSettingsSchema } from './shared/resources.js'
import { containerSandboxSchema } from './tasks/container-sandbox.js'
import { attachmentSchema, MAX_ATTACHMENTS } from './shared/attachments.js'
import { messageCitationsSchema, replyToReferenceSchema } from './conversation/citations.js'
import { modelDisplayName, reasoningShortLabel } from './tasks/model-display-name.js'
import { Schema, Struct } from 'effect'
import { forgeBindingSchema, forgeProviderSchema } from './scm/forges/forges.js'
import type { TaskSummary, TaskTurnSummary } from './tasks/task-summary.js'
export const approvalPolicySchema = Schema.Literals([
  'untrusted',
  'on-failure',
  'on-request',
  'never',
])
export type ApprovalPolicy = Schema.Schema.Type<typeof approvalPolicySchema>
export const sandboxModeSchema = Schema.Literals([
  'read-only',
  'workspace-write',
  'danger-full-access',
])
export type SandboxMode = Schema.Schema.Type<typeof sandboxModeSchema>
export const executionSchema = Schema.Literals(['main', 'worktree'])
export const providerSchema = Schema.Literals([
  'codex',
  'opencode',
  'claude',
  'vibe',
  'hermes',
  'copilot',
  'grok',
  'muse',
  'cursor',
  'pi',
  'acp',
])
export const agentIconSchema = Schema.Literals([
  'bot',
  'code',
  'wrench',
  'shield',
  'bug',
  'search',
  'rocket',
  'terminal',
  'pen',
  'brain',
  'flask',
])
export const agentPresetSchema = mutableStruct({
  icon: Schema.optional(agentIconSchema),
  resources: Schema.optional(resourceSettingsSchema),
  id: Schema.String,
  name: minValue(Schema.String, 1),
  provider: providerSchema,
  model: Schema.String,
  reasoning: Schema.optional(maxValue(Schema.String, 100)),
  serviceTier: Schema.optional(maxValue(Schema.String, 100)),
  cyberAccessProgram: Schema.optional(Schema.Literals(['standard', 'daybreakBlue', 'daybreakRed'])),
  /** Account-linked apps for Claude and Codex; omitted inherits the provider's settings. */
  cloudIntegrations: Schema.optional(Schema.Boolean),
  instructions: Schema.String,
  permission: Schema.Literals(['ask', 'read-only', 'workspace-write', 'auto', 'full-access']),
  approvalPolicy: Schema.optional(approvalPolicySchema),
  sandboxMode: Schema.optional(sandboxModeSchema),
  endpoint: Schema.String,
  executablePath: Schema.optional(Schema.String),
  configDirectory: Schema.optional(Schema.String),
  args: Schema.optional(mutableArray(Schema.String)),
  envSecrets: Schema.optional(agentSecretReferencesSchema),
  env: Schema.optional(
    Schema.Record(Schema.String, Schema.String).pipe(
      Schema.check(
        Schema.makeFilter((env) =>
          Object.keys(env).every(
            (name) =>
              /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
              ![
                'DOVO_OWNER_TOKEN',
                'DOVO_CUA_HOST_TOKEN',
                'DOVO_CUA_HOST_URL',
                'DOVO_CUA_HOST_FILE',
                'DOVO_NOTIFICATION_RELAY_TOKEN',
                'DOVO_DEVICE_TOKEN',
                'ELECTRON_RUN_AS_NODE',
              ].includes(name.toUpperCase()),
          ),
        ),
      ),
    ),
  ),
  acpInstallationId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  acpMode: Schema.optional(maxValue(Schema.String, 200)),
  acpConfig: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})
export const agentSchema = mutableStruct({
  ...agentPresetSchema.fields,
  globalPreset: Schema.optional(agentPresetSchema),
  serverOverride: Schema.optional(Schema.Boolean),
})
export const taskHarnessSchema = agentPresetSchema.mapFields(Struct.omit(['id', 'name', 'icon']))
export type TaskHarness = Schema.Schema.Type<typeof taskHarnessSchema>
export const automaticDifficultyChoices = [
  { id: 'auto', name: 'Auto' },
  { id: 'low', name: 'Low' },
  { id: 'medium', name: 'Medium' },
  { id: 'high', name: 'High' },
  { id: 'xhigh', name: 'Extra High' },
] as const
export const taskModelSelectionDifficultySchema = Schema.Literals([
  'auto',
  'low',
  'medium',
  'high',
  'xhigh',
])
export const taskModelSelectionSchema = Schema.Literals(['inherit', 'auto', 'smart'])
export const projectTaskDefaultsSchema = mutableStruct({
  modelSelection: Schema.optional(Schema.Literals(['fixed', 'smart'])),
  /** Preferred paired server for this project; used only when that server has an online copy. */
  defaultServerId: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
  setupCommand: Schema.optional(maxValue(Schema.String, 20000)),
  permission: Schema.optional(agentSchema.fields.permission),
  approvalPolicy: Schema.optional(Schema.NullOr(approvalPolicySchema)),
  sandboxMode: Schema.optional(Schema.NullOr(sandboxModeSchema)),
  harness: Schema.optional(taskHarnessSchema.mapFields(Struct.omit(['resources']))),
  execution: Schema.optional(executionSchema),
  submodules: Schema.optional(Schema.Literals(['none', 'direct', 'recursive'])),
  // A fixed default base branch was replaced by Start from origin; older saved values are dropped
  // on read. A task can still pick its own base branch before its first message.
  /** Start worktrees from origin (fetched first) instead of the local branch. */
  worktreeFromOrigin: Schema.optional(Schema.Boolean),
  /** Default container sandbox for new threads in this project. */
  containerSandbox: Schema.optional(containerSandboxSchema),
})
export type ProjectTaskDefaults = Schema.Schema.Type<typeof projectTaskDefaultsSchema>
/** A one-tap command for a project, such as "Run tests", run in the task's terminal. */
export const projectActionSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 60),
  command: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 4000),
})
export type ProjectAction = Schema.Schema.Type<typeof projectActionSchema>
/** A reusable prompt for a project, inserted in the composer by typing "#" and its name. */
export const savedPromptSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 60),
  text: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 20000),
})
export type SavedPrompt = Schema.Schema.Type<typeof savedPromptSchema>
export const linkedCheckoutSchema = mutableStruct({
  id: maxValue(
    minValue(Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/))), 1),
    100,
  ),
  repositoryId: maxValue(minValue(Schema.String, 1), 200),
  execution: executionSchema,
  existingWorktreePath: Schema.optional(maxValue(minValue(Schema.String, 1), 4096)),
  baseBranch: Schema.optional(maxValue(minValue(Schema.String, 1), 300)),
  branch: Schema.optional(maxValue(minValue(Schema.String, 1), 300)),
  access: Schema.Literals(['read-only', 'edit']),
})
export type LinkedCheckout = Schema.Schema.Type<typeof linkedCheckoutSchema>
export const linkedCheckoutsSchema = maxValue(mutableArray(linkedCheckoutSchema), 12)
/** A saved starting point for new tasks in a project: goal, agent and checkout choices. */
export const taskTemplateSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 80),
  objective: maxValue(Schema.String, 20000),
  agentId: Schema.optional(maxValue(Schema.String, 200)),
  harness: Schema.optional(taskHarnessSchema),
  execution: Schema.optional(executionSchema),
  worktreeFromOrigin: Schema.optional(Schema.Boolean),
  setupCommand: Schema.optional(maxValue(Schema.String, 20000)),
  linkedCheckouts: Schema.optional(linkedCheckoutsSchema),
})
export type TaskTemplate = Schema.Schema.Type<typeof taskTemplateSchema>
/** Live lifecycle policy; unlike checkout defaults, this applies to existing tasks too. */
export const taskBehaviorSchema = mutableStruct({
  quotaResume: Schema.optional(Schema.Boolean),
  quotaSnooze: Schema.optional(Schema.Boolean),
  settleMerged: Schema.optional(Schema.Boolean),
  settleClosed: Schema.optional(Schema.Boolean),
  settleInactive: Schema.optional(Schema.Boolean),
  inactiveDays: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 365 })),
    ),
  ),
  autoArchiveSettled: Schema.optional(Schema.Boolean),
  archiveAfterSettledDays: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 365 })),
    ),
  ),
  continueAfterRestart: Schema.optional(Schema.Boolean),
  /** Optional saved agent ID used as automatic pre-acceptance backup when the primary provider fails with quota/capacity/unavailable errors. */
  backupAgentId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Optional ordered list of backup agent IDs tried sequentially before acceptance on quota/capacity/unavailable errors. */
  backupAgentIds: Schema.optional(
    maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 5),
  ),
  /** Optional saved agent ID used to automatically verify completed diffs with a second model before human review. */
  autoVerifyAgentId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Optional per-thread estimated cost guardrail in USD before warning or stepping down. */
  threadCostBudgetUsd: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isGreaterThan(0)),
      Schema.check(Schema.isLessThanOrEqualTo(500)),
    ),
  ),
  /** Optional faster/cheaper saved agent ID used when a thread exceeds `threadCostBudgetUsd`. */
  stepDownAgentId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Maximum bounded automatic CI fix attempts per open PR (0 = off, max 5). Merge remains manual. */
  prAutoPilotMaxAttempts: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
    ),
  ),
})
export type TaskBehavior = Schema.Schema.Type<typeof taskBehaviorSchema>
export const projectIconSchema = maxValue(
  Schema.String.pipe(Schema.check(Schema.isPattern(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/))),
  50000,
)

/** Settings that can inherit across computers and projects. */
export const scopedSettingsValueSchema = mutableStruct({
  /** Null returns to the checkout's local name. */
  projectName: Schema.optional(Schema.NullOr(maxValue(minValue(Schema.String, 1), 200))),
  /** Null resets custom icons across computers without resurrecting local overrides. */
  projectIcon: Schema.optional(Schema.NullOr(projectIconSchema)),
  /** Favorites sort first. False is a revisioned unpin, never an absent value. */
  projectPinned: Schema.optional(Schema.Boolean),
  /** Hidden from new-thread project choices; threads, settings and files are untouched. */
  projectArchived: Schema.optional(Schema.Boolean),
  agents: Schema.optional(maxValue(mutableArray(agentPresetSchema), 100)),
  taskDefaults: Schema.optional(projectTaskDefaultsSchema),
  taskBehavior: Schema.optional(taskBehaviorSchema),
  resources: Schema.optional(resourceSettingsSchema),
  prompts: Schema.optional(maxValue(mutableArray(savedPromptSchema), 40)),
})
export type ScopedSettingsValue = Schema.Schema.Type<typeof scopedSettingsValueSchema>
const settingsRevisionSchema = mutableStruct({
  updatedAt: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  changeId: maxValue(minValue(Schema.String, 1), 100),
})
export const sharedSettingsEntrySchema = mutableStruct({
  key: maxValue(minValue(Schema.String, 1), 600),
  ...settingsRevisionSchema.fields,
  /** A missing map uses the legacy whole-entry revision. A missing category was never edited. */
  revisions: Schema.optional(
    mutableStruct({
      projectName: Schema.optional(settingsRevisionSchema),
      projectIcon: Schema.optional(settingsRevisionSchema),
      projectPinned: Schema.optional(settingsRevisionSchema),
      projectArchived: Schema.optional(settingsRevisionSchema),
      agents: Schema.optional(settingsRevisionSchema),
      taskDefaults: Schema.optional(settingsRevisionSchema),
      taskBehavior: Schema.optional(settingsRevisionSchema),
      resources: Schema.optional(settingsRevisionSchema),
      prompts: Schema.optional(settingsRevisionSchema),
    }),
  ),
  value: scopedSettingsValueSchema,
})
export const sharedSettingsSchema = maxValue(mutableArray(sharedSettingsEntrySchema), 300)
export type SharedSettingsEntry = Schema.Schema.Type<typeof sharedSettingsEntrySchema>
export const settingsScopeSchema = Schema.Literals([
  'global',
  'environment',
  'organization',
  'project',
  'environment-project',
])
export type SettingsScope = Schema.Schema.Type<typeof settingsScopeSchema>
export const scopedSettingsSchema = mutableStruct({
  environment: scopedSettingsValueSchema,
  shared: sharedSettingsSchema,
})
export const organizationNameSchema = maxValue(
  minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1),
  80,
)
export const organizationIdSchema = maxValue(minValue(Schema.String, 1), 200)
export const SCRATCH_PROJECT_ID = 'dovo:scratch'
export const repositorySchema = mutableStruct({
  organizationId: Schema.optional(organizationIdSchema),
  /** Projected display name. Older workspaces also stored this as the membership. */
  organization: Schema.optional(organizationNameSchema),
  /** Shared display label, projected independently of the local checkout name. */
  sharedName: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Last confirmed identity for presentation while a checkout is unavailable. */
  presentationIdentity: Schema.optional(Schema.String),
  /** Local checkout label, retained when the snapshot projects a shared name. */
  localName: Schema.optional(Schema.String),
  /** Missing means a Git project, preserving existing workspaces. */
  kind: Schema.optional(Schema.Literals(['folder', 'scratch'])),
  /** User-selected project icon, stored as a small PNG for every client. */
  iconOverride: Schema.optional(projectIconSchema),
  /** Stored for this computer; snapshots project the shared Git-identity value when present. */
  pinned: Schema.optional(Schema.Boolean),
  archived: Schema.optional(Schema.Boolean),
  /** Derived from files in the project checkout by the runtime. */
  discoveredIcon: Schema.optional(
    maxValue(
      Schema.String.pipe(
        Schema.check(Schema.isPattern(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)),
      ),
      50000,
    ),
  ),
  /** Exact commands the owner has approved for this project. */
  approvedCommands: Schema.optional(
    maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 4000)), 100),
  ),
  /** Web browsing and search approved by the owner for this project. */
  approvedWebRequests: Schema.optional(Schema.Boolean),
  agents: Schema.optional(maxValue(mutableArray(agentPresetSchema), 100)),
  templates: Schema.optional(maxValue(mutableArray(taskTemplateSchema), 30)),
  actions: Schema.optional(maxValue(mutableArray(projectActionSchema), 20)),
  prompts: Schema.optional(maxValue(mutableArray(savedPromptSchema), 40)),
  /** Runtime-derived PR target, including explicit forge bindings. No credentials. */
  pullIdentity: Schema.optional(Schema.String),
  gitIdentity: Schema.optional(Schema.String),
  gitIdentityError: Schema.optional(Schema.String),
  taskDefaults: Schema.optional(projectTaskDefaultsSchema),
  taskBehavior: Schema.optional(taskBehaviorSchema),
  forge: Schema.optional(forgeBindingSchema),
  jira: Schema.optional(jiraBindingSchema),
  resources: Schema.optional(resourceSettingsSchema),
  id: Schema.String,
  name: minValue(Schema.String, 1),
  path: minValue(Schema.String, 1),
  branch: Schema.String,
})
export const deleteProjectSchema = strictStruct({
  repositoryId: maxValue(minValue(Schema.String, 1), 200),
})
export type DeleteProject = Schema.Schema.Type<typeof deleteProjectSchema>
const reviewVersionSchema = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
)
const gitFileChangeSchema = Schema.Literals([
  'unchanged',
  'added',
  'modified',
  'deleted',
  'type-changed',
  'renamed',
  'copied',
  'unmerged',
  'untracked',
  'unknown',
])
export const fileSchema = mutableStruct({
  path: Schema.String,
  before: Schema.String,
  after: Schema.String,
  viewed: Schema.Boolean,
  changedSinceViewed: Schema.optional(Schema.Literal(true)),
  diskContents: Schema.optional(Schema.String),
  preview: Schema.optional(filePreviewMetadataSchema),
  workingRevision: Schema.optional(Schema.String),
  comparisonRevision: Schema.optional(Schema.String),
  // Working scans only. Older runtimes and historical reviews may omit this metadata.
  gitStatus: Schema.optional(
    mutableStruct({ index: gitFileChangeSchema, workingTree: gitFileChangeSchema }),
  ),
})
export const diffCommentSchema = mutableStruct({
  side: Schema.Literals(['additions', 'deletions']),
  start: Schema.Number.pipe(Schema.check(Schema.isFinite()))
    .pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
      ),
    )
    .pipe(Schema.check(Schema.isGreaterThan(0))),
  end: Schema.Number.pipe(Schema.check(Schema.isFinite()))
    .pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
      ),
    )
    .pipe(Schema.check(Schema.isGreaterThan(0))),
  excerpt: Schema.String,
  body: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 10000),
})
export const taskFeedbackSchema = refine(
  mutableStruct({
    ...diffCommentSchema.fields,
    ...{
      id: minValue(Schema.String, 1),
      path: minValue(Schema.String, 1),
    },
  }),
  (v) => v.end >= v.start,
  'Invalid line range',
)
// Keep nested message/sync declarations bounded while retaining the full harness codec.
const turnHarnessSchema: Schema.Codec<
  TaskHarness,
  Schema.Codec.Encoded<typeof taskHarnessSchema>
> = taskHarnessSchema
/** Queued settings, bound to the thread's provider and ACP installation.
 * Model/reasoning become thread defaults on admission on supporting runtimes;
 * other harness settings remain scoped to the message.
 */
export const turnSettingsSchema = strictStruct({
  provider: providerSchema,
  acpInstallationId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  model: maxValue(Schema.String, 500),
  reasoning: maxValue(Schema.String, 200),
  harness: Schema.optional(turnHarnessSchema),
})
export type TurnSettings = Schema.Schema.Type<typeof turnSettingsSchema>
/** Stable across object key ordering and JSON persistence of optional fields. */
export function turnSettingsKey(settings?: TurnSettings | null) {
  return JSON.stringify(settings ?? null, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  )
}
export function sameTurnSettings(a?: TurnSettings | null, b?: TurnSettings | null) {
  return !a || !b ? !a && !b : turnSettingsKey(a) === turnSettingsKey(b)
}
export function agentTurnSettings(agent: TaskHarness, full = false): TurnSettings {
  return {
    provider: agent.provider,
    ...(agent.acpInstallationId ? { acpInstallationId: agent.acpInstallationId } : {}),
    model: agent.model,
    reasoning: agent.reasoning ?? '',
    ...(full ? { harness: Schema.decodeUnknownSync(taskHarnessSchema)(agent) } : {}),
  }
}
export function turnSettingsMatchHarness(settings: TurnSettings, agent: TaskHarness) {
  return (
    settings.provider === agent.provider &&
    settings.acpInstallationId === agent.acpInstallationId &&
    (!settings.harness ||
      (settings.harness.provider === settings.provider &&
        settings.harness.acpInstallationId === settings.acpInstallationId))
  )
}
export function applyTurnSettings<T extends TaskHarness>(agent: T, settings?: TurnSettings): T {
  if (!settings) return agent
  const selected = { ...agent }
  if (settings.harness) {
    // A full snapshot replaces optional fields too; clearing a setting must not inherit it again.
    for (const key of Object.keys(taskHarnessSchema.fields))
      Reflect.set(selected, key, Reflect.get(settings.harness, key))
  } else if (settings.model !== agent.model) {
    selected.serviceTier = undefined
    selected.cyberAccessProgram = undefined
  }
  return { ...selected, model: settings.model, reasoning: settings.reasoning }
}
/** Preview the inherited model at a queue position without inheriting one-turn permissions. */
export function queuedModelAgent<T extends TaskHarness>(
  agent: T,
  queue: readonly Pick<Task['messages'][number], 'id' | 'turnSettings'>[] = [],
  beforeMessageId?: string,
): T {
  let selected = agent
  for (const message of queue) {
    if (message.id === beforeMessageId) break
    if (!message.turnSettings || !turnSettingsMatchHarness(message.turnSettings, selected)) continue
    const next = applyTurnSettings(selected, message.turnSettings)
    selected = {
      ...selected,
      model: next.model,
      reasoning: next.reasoning,
      serviceTier: next.serviceTier,
      cyberAccessProgram: next.cyberAccessProgram,
    }
  }
  return selected
}
export function turnSettingsLabel(settings: TurnSettings) {
  const model = settings.model ? modelDisplayName(settings.model) : 'Provider default'
  const reasoning = settings.reasoning ? reasoningShortLabel(settings.reasoning) : ''
  return reasoning ? `${model} · ${reasoning}` : model
}
export const messageAudienceSchema: Schema.Codec<'user' | 'agent', 'user' | 'agent'> =
  Schema.Literals(['user', 'agent'])
export const turnTriggerSchema: Schema.Codec<
  'user' | 'subagent' | 'mixed',
  'user' | 'subagent' | 'mixed'
> = Schema.Literals(['user', 'subagent', 'mixed'])
export const messageSchema = mutableStruct({
  /** Runtime-authored source; client sends cannot choose another sender. */
  source: Schema.optional(messageSourceSchema),
  turnSettings: Schema.optional(turnSettingsSchema),
  id: Schema.String,
  role: Schema.Literals(['user', 'assistant']),
  text: Schema.String,
  /** Runtime-generated delegated result, distinct from a user prompt. */
  subagentResultId: Schema.optional(Schema.String),
  /** Runtime-authored visibility lane. Omitted defaults to `'user'` for backward compatibility. */
  audience: Schema.optional(messageAudienceSchema),
  /** Ephemeral mid-turn prefix-fork exchange folded cleanly into the User lane. */
  forkedMidTurn: Schema.optional(Schema.Boolean),
  /** True when a mid-turn prefix fork also handed a directive off to the live Agent. */
  forkedSteered: Schema.optional(Schema.Boolean),
  /** Truthful delivery outcome for a mid-turn reply or coordinator handoff. */
  forkedDelivery: Schema.optional(Schema.Literals(['steered', 'queued', 'answered'])),
  /** Primary Agent subthread that executed or produced this Main Thread message. */
  routedAgentThreadId: Schema.optional(Schema.String),
  /** Corresponding message ID inside the linked Agent subthread. */
  routedAgentMessageId: Schema.optional(Schema.String),
  /** Physical execution owning this input or response; steering retains the same execution. */
  turnId: Schema.optional(Schema.String),
  /** Exact completed provider-message offsets within accumulated assistant text. */
  textBreaks: Schema.optional(
    mutableArray(
      Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
    ),
  ),
  bookmarked: Schema.optional(Schema.Boolean),
  file: Schema.optional(Schema.String),
  attachments: Schema.optional(maxValue(mutableArray(attachmentSchema), MAX_ATTACHMENTS)),
  diffComment: Schema.optional(diffCommentSchema),
  createdAt: Schema.optional(Schema.String),
  /** Sent in plan mode: the agent is asked to propose a plan before changing anything. */
  plan: Schema.optional(Schema.Boolean),
  /** A request for the agent to review its changes; its reply lists findings. */
  review: Schema.optional(Schema.Boolean),
  /** Structured quoted excerpts from earlier assistant replies or proposed plans. */
  citations: Schema.optional(messageCitationsSchema),
  /** Direct reference to a specific earlier assistant message this prompt replies to. */
  replyTo: Schema.optional(replyToReferenceSchema),
})
export const taskPullSchema = mutableStruct({
  provider: Schema.optional(forgeProviderSchema),
  connectionId: Schema.optional(Schema.String),
  /** The PR's source branch for display; headRef and headSha determine its checkout. */
  headBranch: Schema.optional(Schema.String),
  /** Source repository for updates, which can differ from the PR's target repository. */
  headCloneUrl: Schema.optional(urlSchema({ protocol: /^https?$/ })),
  checkoutMode: Schema.optional(Schema.Literals(['new-branch', 'pr-branch'])),
  headRef: Schema.optional(Schema.String),
  cloneUrl: Schema.optional(
    urlSchema({
      protocol: /^https?$/,
    }),
  ),
  number: Schema.Number.pipe(Schema.check(Schema.isFinite()))
    .pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
      ),
    )
    .pipe(Schema.check(Schema.isGreaterThan(0))),
  url: urlSchema({
    protocol: /^https?$/,
  }),
  repositoryUrl: urlSchema({
    protocol: /^https?$/,
  }),
  headSha: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{40}$/))),
  baseSha: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{40}$/))),
})
/** Internal delivery omits attachments, model overrides and user editing controls. */
export type SubagentNotification = {
  id: string
  role: 'user'
  text: string
  subagentResultId?: string
  createdAt: string
}
export type MidTurnUserContextEntry = {
  id: string
  userText: string
  assistantText: string
  createdAt: string
}
export const midTurnUserContextEntrySchema: Schema.Codec<
  MidTurnUserContextEntry,
  MidTurnUserContextEntry
> = mutableStruct({
  id: Schema.String,
  userText: Schema.String,
  assistantText: Schema.String,
  createdAt: Schema.String,
})
export const subagentNotificationSchema: Schema.Codec<SubagentNotification, SubagentNotification> =
  mutableStruct({
    id: Schema.String,
    role: Schema.Literal('user'),
    text: Schema.String,
    subagentResultId: Schema.optional(Schema.String),
    createdAt: Schema.String,
  })
export const queuedMessageSchema = mutableStruct({
  ...messageSchema.fields,
  ...{
    role: Schema.Literal('user'),
    createdAt: Schema.String,
    steering: Schema.optional(Schema.Boolean),
    paused: Schema.optional(Schema.Boolean),
    explicitQueue: Schema.optional(Schema.Boolean),
    /** Access that applied when a person queued this message. Older runtimes omit it. */
    accessAtQueue: Schema.optional(
      mutableStruct({
        provider: providerSchema,
        permission: agentSchema.fields.permission,
        approvalPolicy: agentSchema.fields.approvalPolicy,
        sandboxMode: agentSchema.fields.sandboxMode,
      }),
    ),
    /** Paused by the runtime because its turn would start with more access. */
    accessReview: Schema.optional(Schema.Literal(true)),
  },
})
export const linkedCheckpointSchema = mutableStruct({
  undone: Schema.optional(mutableStruct({ at: Schema.String, backup: Schema.String })),
  nestedWorktree: Schema.optional(Schema.Literal(true)),
  checkoutId: Schema.String,
  repositoryName: Schema.optional(Schema.String),
  repositoryId: Schema.String,
  directory: Schema.String,
  branch: Schema.optional(Schema.String),
  before: Schema.String,
  after: Schema.optional(Schema.String),
  files: mutableArray(fileSchema),
  omitted: mutableArray(Schema.String),
  error: Schema.optional(Schema.String),
})
export type LinkedCheckpoint = Schema.Schema.Type<typeof linkedCheckpointSchema>
export const turnCheckpointSchema = mutableStruct({
  sharedCheckout: Schema.optional(Schema.Literal(true)),
  // Legacy recovery state. Reviewing the backup releases an interrupted restore.
  undoBackupReviewed: Schema.optional(Schema.Literal(true)),
  restorePending: Schema.optional(Schema.Literal(true)),
  linked: Schema.optional(mutableArray(linkedCheckpointSchema)),
  before: Schema.String,
  after: Schema.optional(Schema.String),
  files: mutableArray(fileSchema),
  omitted: mutableArray(Schema.String),
  error: Schema.optional(Schema.String),
  // Older runtimes saved this tree before Undo. Keep it available after backup review.
  undone: Schema.optional(mutableStruct({ at: Schema.String, backup: Schema.String })),
})
const providerStartupStepSchema = Schema.Literals([
  'starting',
  'initializing',
  'opening-session',
  'resuming-session',
  'connecting-tools',
  'sending-prompt',
])
export type ProviderStartupStep = typeof providerStartupStepSchema.Type

export const turnSchema = mutableStruct({
  /** Latest provider-owned retry, replaced in place within this execution. */
  providerRetry: Schema.optional(providerRetrySchema),
  /** One user-visible run can contain replacement provider attempts. */
  runId: Schema.optional(Schema.String),
  /** Runtime-authored turn trigger. Omitted defaults to `'user'`. */
  trigger: Schema.optional(turnTriggerSchema),
  /** Whether this turn settled with zero active or pending child work (safe for User lane). */
  settled: Schema.optional(Schema.Boolean),
  /** Logical execution group linking a user request and its subagent-triggered continuations. */
  executionGroupId: Schema.optional(Schema.String),
  usageAccount: Schema.optional(usageAccountSchema),
  runtimeHost: Schema.optional(Schema.String),
  branch: Schema.optional(Schema.String),
  id: Schema.String,
  assistantId: Schema.String,
  checkpoint: Schema.optional(turnCheckpointSchema),
  /** Optional paired remote computer ID to run this Bot workflow step on. */
  targetRuntimeId: Schema.optional(maxValue(minValue(Schema.Trim, 1), 200)),
  agentId: Schema.String,
  provider: providerSchema,
  /** Friendly harness name for ACP turns (e.g. Antigravity) so history stays readable after switches. */
  harnessLabel: Schema.optional(Schema.String),
  model: Schema.String,
  /** Selection at admission. `model` remains the displayed model for older clients. */
  requestedModel: Schema.optional(Schema.String),
  /** Set only when the provider reports its model. */
  executedModel: Schema.optional(Schema.String),
  reasoning: Schema.optional(Schema.String),
  startedAt: Schema.String,
  finishedAt: Schema.optional(Schema.String),
  status: Schema.Literals(['running', 'completed', 'failed', 'cancelled']),
  /** Who ended an unfinished turn, when the runtime recorded it. */
  endCause: Schema.optional(Schema.Literals(['user', 'provider', 'connection'])),
  error: Schema.optional(Schema.String),
  /** Provider-reported retry time for a rate-limited turn. */
  quotaRetryAt: Schema.optional(isoDateTime(Schema.String)),
  /** Tokens this turn used, when the provider reports them. */
  tokens: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  tokenUsage: Schema.optional(
    mutableStruct({
      input: Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
      output: Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
      cacheRead: Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
      cacheWrite: Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
    }),
  ),
  mixedModels: Schema.optional(Schema.Boolean),
  costSource: Schema.optional(Schema.Literals(['provider', 'estimated'])),
  pricingVersion: Schema.optional(Schema.String),
  /** Local standard API price estimate, not an amount billed by a subscription. */
  estimatedCostUsd: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
})
export const taskModelSchema = mutableStruct({
  acpInstallationId: Schema.optional(
    Schema.NullOr(Schema.required(agentSchema.fields.acpInstallationId.schema.schema)),
  ),
  acpMode: agentSchema.fields.acpMode,
  acpConfig: agentSchema.fields.acpConfig,
  model: Schema.optional(agentSchema.fields.model),
  reasoning: agentSchema.fields.reasoning,
  permission: Schema.optional(agentSchema.fields.permission),
  approvalPolicy: Schema.optional(Schema.NullOr(approvalPolicySchema)),
  sandboxMode: Schema.optional(Schema.NullOr(sandboxModeSchema)),
  serviceTier: Schema.optional(
    Schema.NullOr(Schema.required(agentSchema.fields.serviceTier.schema.schema)),
  ),
  cyberAccessProgram: Schema.optional(
    Schema.NullOr(Schema.required(agentSchema.fields.cyberAccessProgram.schema.schema)),
  ),
})
export const taskPullStatusSchema = mutableStruct({
  title: Schema.optional(maxValue(Schema.String, 2000)),
  stack: Schema.optional(pullStackSummarySchema),
  number: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThan(0)),
  ),
  url: maxValue(Schema.String, 2000),
  state: maxValue(Schema.String, 40),
  draft: Schema.optional(Schema.Boolean),
  // 'passed', 'failed' or 'pending'; absent when the pull request has no checks.
  checks: Schema.optional(maxValue(Schema.String, 20)),
  failedChecks: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 200)), 20)),
  checkedAt: Schema.String,
})
export const linkedPullRequestSchema = mutableStruct({
  ...taskPullSchema.mapFields(Struct.pick(['number', 'url', 'provider', 'repositoryUrl'])).fields,
  title: maxValue(Schema.String, 2000),
})
export const taskSchema = mutableStruct({
  /** Optional Brief bound to this thread for durable decisions, specs, prototypes, and work. */
  briefId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** An isolated automation worker owned by a Bot, never the coordinator itself. */
  botJob: Schema.optional(mutableStruct({ botId: Schema.String, runId: Schema.String })),
  /** A saved Bot invocation. Human mentions copy the source on its computer. */
  botMention: Schema.optional(
    mutableStruct({
      runtimeId: Schema.String,
      botId: Schema.String,
      sourceTaskId: Schema.String,
      sourceMessageId: Schema.String,
      /** Agent calls execute on the Bot's computer and record the caller separately. */
      sourceRuntimeId: Schema.optional(Schema.String),
      sourceTitle: Schema.optional(Schema.String),
    }),
  ),
  /** Saved coordinator conversation, owned by the same Bot on this computer. */
  botConversation: Schema.optional(
    mutableStruct({ botId: Schema.String, requestRevision: Schema.String }),
  ),
  /** A read-only conversation projection. Never persisted in the execution workspace. */
  replica: Schema.optional(
    mutableStruct({
      ownerRuntimeId: maxValue(minValue(Schema.String, 1), 200),
      threadId: maxValue(minValue(Schema.String, 1), 200),
      ownerName: maxValue(Schema.String, 200),
      projectName: maxValue(Schema.String, 400),
    }),
  ),
  budget: Schema.optional(
    mutableStruct({
      tokens: Schema.optional(
        Schema.Number.pipe(
          Schema.check(Schema.isFinite()),
          Schema.check(Schema.isInt()),
          Schema.check(Schema.isGreaterThan(0)),
        ),
      ),
      minutes: Schema.optional(
        Schema.Number.pipe(
          Schema.check(Schema.isFinite()),
          Schema.check(Schema.isInt()),
          Schema.check(Schema.isGreaterThan(0)),
        ),
      ),
    }),
  ),
  scheduledMessages: Schema.optional(
    maxValue(
      mutableArray(
        mutableStruct({
          id: Schema.String,
          text: maxValue(minValue(Schema.String, 1), 20000),
          at: isoDateTime(Schema.String),
          failed: Schema.optional(Schema.String),
        }),
      ),
      50,
    ),
  ),
  startAfter: Schema.optional(
    mutableStruct({
      taskId: Schema.String,
      messageId: Schema.String,
      text: maxValue(Schema.String, 20000),
    }),
  ),
  runPhase: Schema.optional(Schema.Literals(['preparing', 'provider', 'finalizing'])),
  /** Control token for the current attempt, allocated before checkout preparation. */
  activeRunId: Schema.optional(Schema.String),
  /** Files modified by background native agents after the foreground turn settled ("Changed after this turn"). */
  postTurnChangedFiles: Schema.optional(
    maxValue(
      mutableArray(
        mutableStruct({
          path: maxValue(Schema.String, 1000),
          writerId: maxValue(Schema.String, 200),
          writerLabel: Schema.optional(maxValue(Schema.String, 200)),
          afterTurnId: Schema.optional(maxValue(Schema.String, 200)),
          recordedAt: isoDateTime(Schema.String),
        }),
      ),
      500,
    ),
  ),
  historyBefore: Schema.optional(Schema.String),
  /** Changes on conversation removals; append/stream updates preserve loaded pages. */
  historyRevision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Derived metadata for turns outside a paged conversation. Never persisted by clients. */
  historyTotals: Schema.optional(
    mutableStruct({
      tokens: Schema.optional(Schema.Number),
      milliseconds: Schema.Number,
      hasChanges: Schema.Boolean,
      undoBackupTurnId: Schema.optional(Schema.String),
      undoableTurnId: Schema.optional(Schema.String),
      pendingUndoTurnId: Schema.optional(Schema.String),
    }),
  ),
  // Admission is durable before checkout preparation; a session alone proves no delivery.
  runAttempt: Schema.optional(
    mutableStruct({
      runId: Schema.optional(Schema.String),
      inputMessageIds: mutableArray(Schema.String),
      /** Internal child notifications admitted atomically; never user conversation messages. */
      subagentInputs: Schema.optional(mutableArray(subagentNotificationSchema)),
      /** Completed ephemeral mid-turn User-thread Q&A exchanges appended to the tail of the next Agent prompt. */
      midTurnUserContext: Schema.optional(mutableArray(midTurnUserContextEntrySchema)),
      turnSettings: Schema.optional(turnSettingsSchema),
      promptAccepted: Schema.Boolean,
      providerStartup: Schema.optional(providerStartupStepSchema),
      cursorRun: Schema.optional(
        mutableStruct({
          id: maxValue(minValue(Schema.String, 1), 200),
          sessionId: maxValue(minValue(Schema.String, 1), 200),
          inputMessageIds: mutableArray(Schema.String),
        }),
      ),
    }),
  ),
  setupCommand: Schema.optional(maxValue(Schema.String, 20000)),
  worktreeSetupComplete: Schema.optional(Schema.Boolean),
  submodules: projectTaskDefaultsSchema.fields.submodules,
  worktreeSubmodulesComplete: Schema.optional(Schema.Boolean),
  // Runtime-owned: this task was forked from another task's turn. `snapshot` is that turn's
  // files; the fork's new worktree is restored to it once, then it is cleared.
  sideChats: Schema.optional(
    mutableArray(
      mutableStruct({
        id: Schema.String,
        title: maxValue(Schema.String, 100),
        draft: maxValue(Schema.String, 4000),
        createdAt: Schema.String,
        messages: mutableArray(
          mutableStruct({
            id: Schema.String,
            question: Schema.String,
            answer: Schema.optional(Schema.String),
            error: Schema.optional(Schema.String),
            status: Schema.Literals(['pending', 'completed', 'failed']),
            createdAt: Schema.String,
          }),
        ),
      }),
    ),
  ),
  forkedFrom: Schema.optional(
    mutableStruct({
      taskId: Schema.String,
      turnId: Schema.optional(Schema.String),
      /** Last source message copied into a conversation or turn fork. */
      messageId: Schema.optional(Schema.String),
      /** Identity of the first send for a fork started from the composer. */
      startFingerprint: Schema.optional(Schema.String),
      head: Schema.optional(Schema.String),
      title: maxValue(Schema.String, 400),
      snapshot: Schema.optional(Schema.String),
    }),
  ),
  sideThread: Schema.optional(
    mutableStruct({
      parentTaskId: Schema.String,
      objective: maxValue(Schema.String, 120000),
      contextMessageCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      parentHistoryRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      contextLastMessageId: Schema.optional(Schema.String),
      contextHash: Schema.String,
      source: Schema.Literals(['snapshot', 'checkpoint', 'head', 'scratch']),
      reviewBaseline: Schema.optional(Schema.String),
      broughtBackThrough: Schema.optional(Schema.String),
      broughtBackText: Schema.optional(Schema.String),
      permissionCeiling: mutableStruct({
        provider: providerSchema,
        permission: agentSchema.fields.permission,
        approvalPolicy: Schema.optional(approvalPolicySchema),
        sandboxMode: Schema.optional(sandboxModeSchema),
      }),
    }),
  ),
  // Runtime-owned: the shared agent checklist, from native events or the regular task tool.
  nativeTodos: Schema.optional(agentTodosSchema),
  nativeGoal: Schema.optional(nativeGoalSchema),
  nativeGoalSupported: Schema.optional(Schema.Boolean),
  // Runtime-owned: how full the agent's context window is, from its latest usage report.
  contextUsage: Schema.optional(
    mutableStruct({
      used: Schema.optional(
        Schema.Number.pipe(
          Schema.check(Schema.isFinite()),
          Schema.check(Schema.isGreaterThanOrEqualTo(0)),
        ),
      ),
      limit: Schema.optional(
        Schema.Number.pipe(Schema.check(Schema.isFinite()), Schema.check(Schema.isGreaterThan(0))),
      ),
      autoCompactLimit: Schema.optional(
        Schema.Number.pipe(Schema.check(Schema.isFinite()), Schema.check(Schema.isGreaterThan(0))),
      ),
      updatedAt: Schema.String,
    }),
  ),
  // Provider-confirmed context reductions; retained across reconnects and restarts.
  compactions: Schema.optional(
    mutableArray(
      mutableStruct({
        at: Schema.String,
        turnId: Schema.String,
        messageId: Schema.optional(Schema.String),
        textOffset: Schema.optional(
          Schema.Number.pipe(
            Schema.check(Schema.isFinite()),
            Schema.check(Schema.isInt()),
            Schema.check(Schema.isGreaterThanOrEqualTo(0)),
          ),
        ),
        sessionId: Schema.String,
        provider: providerSchema,
        trigger: Schema.Literals(['manual', 'auto']),
      }),
    ),
  ),
  // Runtime-owned: primary PR drives checkout and settlement; other linked PRs are informational.
  pullStatus: Schema.optional(taskPullStatusSchema),
  pullStatuses: Schema.optional(maxValue(mutableArray(taskPullStatusSchema), 21)),

  // Runtime-owned checkout progress while runPhase is 'preparing'. Step ids are strings, not
  // literals, so a newer runtime's extra step never breaks an older client's snapshot.
  preparation: Schema.optional(
    mutableStruct({
      steps: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 40)), 12),
      current: maxValue(Schema.String, 40),
      branch: Schema.optional(maxValue(Schema.String, 300)),
      startedAt: Schema.String,
      // Set when the run failed on `current`; kept so clients can show where and offer retry.
      failed: Schema.optional(Schema.Boolean),
    }),
  ),
  linkedCheckoutSetup: Schema.optional(
    mutableArray(mutableStruct({ id: Schema.String, directory: Schema.String })),
  ),
  linkedCheckouts: Schema.optional(linkedCheckoutsSchema),
  /** Agent-requested additions activate at the next fresh turn, preserving the current run's roots. */
  pendingLinkedCheckouts: Schema.optional(linkedCheckoutsSchema),
  checkoutBranch: Schema.optional(Schema.String),
  /** Reuse a registered Git worktree instead of creating one for this task. */
  existingWorktreePath: Schema.optional(maxValue(minValue(Schema.String, 1), 4096)),
  worktreeBaseBranch: Schema.optional(Schema.String),
  /** Runtime-owned base resolved before the task worktree was created. Branch diffs and reviews
   * of `branch` compare against `ref`, or against the starting `commit` once that ref is gone.
   * Neither is recorded when none is known; those compare against the default branch. */
  worktreeBase: Schema.optional(
    mutableStruct({
      branch: maxValue(minValue(Schema.String, 1), 300),
      ref: Schema.optional(maxValue(minValue(Schema.String, 1), 600)),
      commit: Schema.optional(
        Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{40,64}$/))),
      ),
    }),
  ),
  worktreeFromOrigin: Schema.optional(Schema.Boolean),
  /** Copy non-ignored working changes from the current checkout into a fresh worktree. */
  worktreeIncludeChanges: Schema.optional(Schema.Boolean),
  /** Runtime-owned pending snapshot; cleared only after the new checkout receives it. */
  worktreeInitialSnapshot: Schema.optional(
    mutableStruct({ tree: Schema.String, head: Schema.String }),
  ),
  checkoutLocked: Schema.optional(Schema.Boolean),
  /** Container sandbox chosen before the first message. The runtime records the project default
   * on the first run when a client sent none; later project changes never move the thread. */
  containerSandbox: Schema.optional(containerSandboxSchema),
  // Captured on the first submitted input; queued input keeps the lock after removal.
  providerLock: Schema.optional(providerSchema),
  /** Human-selected change for the next turn. Current execution keeps its original settings. */
  pendingHarness: Schema.optional(
    mutableStruct({
      id: Schema.String,
      harness: taskHarnessSchema,
      botRevision: Schema.optional(Schema.String),
      from: Schema.String,
      createdAt: Schema.String,
    }),
  ),
  /** Runtime-owned fresh provider segment. Historical turns retain their original provider. */
  harnessHandoff: Schema.optional(
    mutableStruct({
      id: Schema.String,
      provider: providerSchema,
      harnessLabel: Schema.optional(Schema.String),
      createdAt: Schema.String,
      checkpoint: Schema.optional(Schema.String),
    }),
  ),
  /** Durable execution fence. A moved source remains available for recovery. */
  machineHandoff: Schema.optional(
    mutableStruct({
      id: Schema.String,
      targetRuntimeId: Schema.String,
      state: Schema.Literals(['preparing', 'moved', 'staged']),
      sourceArchived: Schema.optional(Schema.Boolean),
      targetTaskId: Schema.optional(Schema.String),
      checkpoint: Schema.optional(Schema.String),
    }),
  ),
  threadWatches: Schema.optional(mutableArray(threadWatchSummarySchema)),
  /** Runtime-owned links to conversations that stayed on other computers when this thread moved. */
  sideConversationsElsewhere: Schema.optional(sideConversationsSchema),
  /** Navigation provenance, never an authorization or permission grant. */
  spawnParent: Schema.optional(threadParentSchema),
  /** Explicit reversible parent link grouping a normal thread as a subthread under another thread. */
  groupedParent: Schema.optional(threadGroupedParentSchema),
  /** Runtime-owned identity of a terminal failure; unchanged by metadata/finalization updates. */
  failureVersion: Schema.optional(maxValue(Schema.String, 64)),
  acknowledgedSubagentFailures: Schema.optional(
    maxValue(mutableArray(maxValue(Schema.String, 64)), 200),
  ),
  /** Logical delegation depth for children whose parent lives on another checkout/computer. */
  coordinationDepth: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  ),
  watchCounts: Schema.optional(threadWatchCountsSchema),
  /** Runtime-owned pointer from a Main Thread to its primary Agent subthread in the hierarchy. */
  agentThreadId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  delegation: Schema.optional(
    mutableStruct({
      fingerprint: Schema.optional(maxValue(Schema.String, 64)),
      /** Distinguishes a primary routed Agent subthread from ad-hoc spawned subagents. */
      role: Schema.optional(Schema.Literals(['subagent', 'agent-thread'])),
      /** Present on durable children; absent on legacy turn-owned children. */
      completion: Schema.optional(Schema.Literals(['pending', 'queued', 'read', 'disposed'])),
      /** Stable completion receipt for the latest follow-up, independent of turn preparation. */
      resultVersion: Schema.optional(Schema.String),
      parentTaskId: maxValue(minValue(Schema.String, 1), 200),
      parentRunId: maxValue(minValue(Schema.String, 1), 200),
      checkoutId: Schema.optional(Schema.String),
      /** True when a local same-repo subagent owns its own isolated Git worktree. */
      isolatedWorktree: Schema.optional(Schema.Boolean),
      /** Explicit narrower choices survive parent policy changes. Other dimensions follow. */
      permissionLimits: Schema.optional(
        mutableStruct({
          permission: Schema.optional(agentSchema.fields.permission),
          approvalPolicy: Schema.optional(approvalPolicySchema),
          sandboxMode: Schema.optional(sandboxModeSchema),
        }),
      ),
      key: maxValue(minValue(Schema.String, 1), 100),
    }),
  ),
  /** Runtime-owned persistent assistant identity. Present only on a Bot's coordinator thread. */
  bot: Schema.optional(botSchema),
  /** Runtime-owned Director record. Demotion keeps the key and sets `enabled: false` for older clients. */
  captain: Schema.optional(captainSchema),
  /** Runtime-owned worker claim. Subthread promotion leaves this independent link intact. */
  directorClaim: Schema.optional(directorClaimSchema),
  /** Runtime-owned new-thread actions prepared by this thread's agent. */
  threadActions: Schema.optional(maxValue(mutableArray(threadActionSchema), maxThreadActions)),
  id: Schema.String,
  title: minValue(Schema.String, 1),
  repositoryId: Schema.String,
  execution: Schema.optional(executionSchema),
  agentName: Schema.optional(maxValue(Schema.String, 200)),
  agentIcon: Schema.optional(agentIconSchema),
  /** Optional paired remote computer ID to run this Bot workflow step on. */
  targetRuntimeId: Schema.optional(maxValue(minValue(Schema.Trim, 1), 200)),
  agentId: Schema.String,
  status: Schema.Literals(['draft', 'running', 'review', 'done', 'failed', 'cancelled']),
  createdAt: Schema.String,
  /** Most recent accepted prompt, excluding question answers and generated agent input. */
  lastPromptAt: Schema.optional(Schema.String),
  messages: mutableArray(messageSchema),
  files: mutableArray(fileSchema),
  /** Runtime-owned allocator; file versions remain monotonic after removal and readdition. */
  fileReviewVersion: Schema.optional(reviewVersionSchema),
  fileReviewVersions: Schema.optional(Schema.Record(Schema.String, reviewVersionSchema)),
  /** Runtime-computed distinct artifact count for this thread (avoids eager list polling). */
  artifactCount: Schema.optional(Schema.Number),
  draft: Schema.String,
  /** Runtime-owned proof of the last composer send; cleared by subsequent draft edits. */
  draftConsumption: Schema.optional(
    mutableStruct({ messageId: Schema.String, textHash: Schema.String }),
  ),
  draftTurnSettings: Schema.optional(Schema.NullOr(turnSettingsSchema)),
  /** The next composer message asks for a read-only plan turn. */
  draftPlan: Schema.optional(Schema.Boolean),
  draftAttachments: Schema.optional(maxValue(mutableArray(attachmentSchema), MAX_ATTACHMENTS)),
  example: Schema.Boolean,
  origin: Schema.optional(Schema.String),
  pullRequest: Schema.optional(taskPullSchema),
  // Informational links never select or change the checkout used for execution.
  linkedPullRequests: Schema.optional(maxValue(mutableArray(linkedPullRequestSchema), 20)),
  ignoredPullRequestUrls: Schema.optional(
    maxValue(mutableArray(maxValue(Schema.String, 2000)), 100),
  ),
  workItem: Schema.optional(taskWorkItemSchema),
  sessionId: Schema.optional(Schema.String),
  sessionAgentId: Schema.optional(Schema.String),
  /** Runtime-owned terminal import receipt, persisted with the authoritative task history. */
  importedCodexSession: Schema.optional(
    mutableStruct({
      key: Schema.String,
      sessionId: Schema.String,
      home: Schema.String,
      transcriptPath: Schema.String,
      cwd: Schema.String,
      importedAt: Schema.String,
    }),
  ),
  importedPiSession: Schema.optional(
    mutableStruct({
      key: Schema.String,
      sessionId: Schema.String,
      directory: Schema.String,
      transcriptPath: Schema.String,
      /** Runtime-owned copy; the terminal's original file is never used for continuation. */
      privatePath: Schema.optional(Schema.String),
      cwd: Schema.String,
      importedAt: Schema.String,
    }),
  ),
  error: Schema.optional(Schema.String),
  activity: Schema.optional(Schema.String),
  updatedAt: Schema.optional(Schema.String),
  lastViewedTurnId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  viewedRevision: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isFinite()))
      .pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      )
      .pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
  pinned: Schema.optional(Schema.Boolean),
  autoSettled: Schema.optional(Schema.Boolean),
  /** Per-thread overrides; omitted fields inherit the project/runtime policy. */
  settleBehavior: Schema.optional(
    mutableStruct({
      settleMerged: taskBehaviorSchema.fields.settleMerged,
      settleClosed: taskBehaviorSchema.fields.settleClosed,
      settleInactive: taskBehaviorSchema.fields.settleInactive,
      inactiveDays: taskBehaviorSchema.fields.inactiveDays,
    }),
  ),
  archiveAfterSettledDays: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 365 })),
    ),
  ),
  /** Runtime-owned clock; reopening clears it, settling starts a fresh period. */
  settledAt: Schema.optional(isoDateTime(Schema.String)),
  /** Runtime-owned idle lifecycle: finished work with active feedback watches. */
  waitingForFeedback: Schema.optional(Schema.Boolean),
  // Legacy archived flag means Settled; archivedAt hides the thread from normal lists.
  archived: Schema.optional(Schema.Boolean),
  archivedAt: Schema.optional(Schema.NullOr(isoDateTime(Schema.String))),
  subagents: Schema.optional(mutableArray(subagentSchema)),
  workflows: Schema.optional(maxValue(mutableArray(workflowSchema), 50)),
  quotaContinuation: Schema.optional(
    mutableStruct({
      turnId: Schema.String,
      at: isoDateTime(Schema.String),
      resume: Schema.Boolean,
      requested: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** Runtime-owned timestamps for the current worker's queue and admission. */
  workerAdmission: Schema.optional(
    mutableStruct({ queuedAt: Schema.String, admittedAt: Schema.optional(Schema.String) }),
  ),
  /** Runtime-owned: new unattended work waits because the spend limit was reached. */
  spendPause: Schema.optional(spendPauseSchema),
  /** Runtime-owned: unattended turns or verification are paused in the Decision Deck. */
  decisionDeckPause: Schema.optional(taskDecisionDeckPauseSchema),
  /** Lightweight agent- or human-updated milestone status shown in sidebar rows. */
  statusCheckpoint: Schema.optional(taskStatusCheckpointSchema),
  /** Shared identifier linking parallel Best-of-N Model Race competitor threads. */
  raceId: Schema.optional(Schema.String),
  /** Short competitor label shown in the in-thread Model Race comparison bar. */
  raceLabel: Schema.optional(Schema.String),
  /** User-defined thread tags used for organization and Recording Mode privacy filtering. */
  tags: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 40)), 24)),
  /** Opt-in: clear provider session before each scheduled run while keeping thread history. */
  freshSessionEachRun: Schema.optional(Schema.Boolean),
  snoozedUntil: Schema.optional(Schema.NullOr(isoDateTime(Schema.String))),
  agentOverrides: Schema.optional(taskModelSchema),
  harness: Schema.optional(Schema.NullOr(taskHarnessSchema)),
  /** Explicit harness or model-mode choice; pending modes still resolve the target project defaults. */
  harnessCustomized: Schema.optional(Schema.Boolean),
  /** Pending first-turn model selection; removed after resolution. */
  modelSelection: Schema.optional(taskModelSelectionSchema),
  /** Difficulty preference for pending Tune/Maestro selection, independent of task defaults. */
  modelSelectionDifficulty: Schema.optional(taskModelSelectionDifficultySchema),
  /** Resolve projects on the selected runtime before the first prompt. */
  autoProject: Schema.optional(Schema.Boolean),
  autoProjectExecution: Schema.optional(executionSchema),
  /** Runtime-owned notice: Scope resolved this thread to General without a project match. */
  autoProjectFallback: Schema.optional(Schema.Boolean),
  queue: Schema.optional(mutableArray(queuedMessageSchema)),
  /** Durable child notifications, separate from editable user follow-ups. */
  subagentInbox: Schema.optional(mutableArray(subagentNotificationSchema)),
  /** Durable mid-turn User-thread Q&A exchanges waiting to append to the tail of the next Agent turn. */
  pendingMidTurnContext: Schema.optional(mutableArray(midTurnUserContextEntrySchema)),
  /** Runtime-owned coordination event counters for the Agent thread pane. */
  agentThreadEventCount: Schema.optional(Schema.Number),
  agentThreadRevision: Schema.optional(Schema.Number),
  queuePaused: Schema.optional(Schema.Boolean),
  restartRecovery: Schema.optional(
    mutableStruct({
      kind: Schema.Literals(['turn', 'queue']),
      automatic: Schema.Boolean,
      pendingSetupId: Schema.optional(Schema.String),
      resumeRequested: Schema.optional(Schema.Boolean),
    }),
  ),
  turns: Schema.optional(mutableArray(turnSchema)),
  consumedMessageIds: Schema.optional(mutableArray(Schema.String)),
  /** Compact revision-bound proof summary for inbox rows and iOS Live Activities. */
  proofSummary: Schema.optional(
    mutableStruct({
      status: Schema.Literals(['passed', 'failed', 'missing', 'stale']),
      checksPassed: Schema.Number,
      checksFailed: Schema.Number,
      visualCaptures: Schema.Number,
      revision: Schema.optional(Schema.String),
      label: Schema.String,
    }),
  ),
  /** Projected on overview summaries when the newest prompt asked for a plan awaiting approval. */
  planAwaitingApproval: Schema.optional(Schema.Boolean),
})
export const automationReviewPromptSchema = mutableStruct({
  instructions: Schema.optional(maxValue(Schema.String, 4000)),
  link: Schema.optional(maxValue(Schema.String, 2000)),
  requireReason: Schema.optional(Schema.Boolean),
})
export const automationStepPoolSchema = mutableStruct({
  name: maxValue(minValue(Schema.Trim, 1), 120),
  limit: Schema.Int.check(Schema.isGreaterThan(0)),
})
export const nodeDataSchema = mutableStruct({
  stepPool: Schema.optional(automationStepPoolSchema),
  /** Selected upstream task results. Omission preserves independent step prompts. */
  inputFrom: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 32)),
  inputFiles: Schema.optional(Schema.Boolean),
  /** A JSON Schema document for the final reply of this task step. */
  resultSchema: Schema.optional(maxValue(Schema.String, 32000)),
  kind: Schema.Literals(['trigger', 'task', 'review']),
  /** A review gate can advance automatically when its pinned CI attempt succeeds. */
  pipelineWait: Schema.optional(pipelineWaitSchema),
  reviewPrompt: Schema.optional(automationReviewPromptSchema),
  label: Schema.String,
  trigger: Schema.Literals(['manual', 'schedule', 'once', 'webhook', 'github', 'mcp-event']),
  /** Local date/time (YYYY-MM-DDTHH:mm), interpreted in timezone. */
  runAt: Schema.optional(Schema.String),
  github: Schema.optional(githubTriggerSchema),
  mcpEvent: Schema.optional(mcpEventTriggerSchema),
  schedule: Schema.String,
  timezone: Schema.String,
  objective: Schema.String,
  /** Optional paired remote computer ID to run this Bot workflow step on. */
  targetRuntimeId: Schema.optional(maxValue(minValue(Schema.Trim, 1), 200)),
  agentId: Schema.String,
  harness: Schema.optional(taskHarnessSchema),
  agentOverrides: taskSchema.fields.agentOverrides,
  repositoryId: Schema.String,
  execution: Schema.optional(executionSchema),
  linkedCheckouts: Schema.optional(linkedCheckoutsSchema),
  /** Bot task steps use isolated workers with the Bot's settings and report back. */
  botId: Schema.optional(
    maxValue(minValue(Schema.String, 1), 200).annotate({
      description:
        'For a Bot job, set data.kind to task and data.botId to the existing Bot thread ID on this computer. The objective runs in an isolated worker with its saved settings and reports back to the Bot; project and agent fields are ignored.',
    }),
  ),
})
export const flowNodeSchema = mutableStruct({
  id: Schema.String,
  type: Schema.Literal('automation'),
  position: mutableStruct({
    x: Schema.Number.pipe(Schema.check(Schema.isFinite())),
    y: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  }),
  data: nodeDataSchema,
})
export const flowEdgeSchema = mutableStruct({
  id: Schema.String,
  source: Schema.String,
  target: Schema.String,
})
export const automationSchema = mutableStruct({
  policy: Schema.optional(routinePolicySchema),
  monitor: Schema.optional(routineMonitorSchema),
  id: Schema.String,
  name: minValue(Schema.String, 1),
  nodes: mutableArray(flowNodeSchema),
  edges: mutableArray(flowEdgeSchema),
  enabled: Schema.optional(Schema.Boolean),
})
export const workspaceSchema = mutableStruct({
  version: Schema.Literal(1),
  agents: mutableArray(agentSchema),
  repositories: mutableArray(repositorySchema),
  tasks: mutableArray(taskSchema),
  automations: mutableArray(automationSchema),
  runtimeAddress: Schema.String,
  planLimits: Schema.optional(mutableArray(planLimitSchema)),
  jiraSources: Schema.optional(mutableArray(jiraSourceSchema)),
  jiraIssueLinks: Schema.optional(mutableArray(jiraIssueLinkSchema)),
})
export type Agent = Schema.Schema.Type<typeof agentSchema>
export type Repository = Schema.Schema.Type<typeof repositorySchema>
/** Keep managed General threads consistent with runtimes that still save the legacy name. */
export function projectDisplayName(
  repository: Pick<Repository, 'kind' | 'name'> | undefined,
  fallback = 'No Project',
) {
  return repository?.kind === 'scratch' ? 'No Project' : (repository?.name ?? fallback)
}
/** Display context only: a General thread keeps its original execution project. */
export function taskDisplayProject(
  task: Pick<Task, 'repositoryId' | 'linkedCheckouts' | 'pendingLinkedCheckouts'>,
  repositories: readonly Repository[],
) {
  const primary = repositories.find((repository) => repository.id === task.repositoryId)
  if (primary?.kind !== 'scratch') return primary
  const first = (task.pendingLinkedCheckouts ?? task.linkedCheckouts)?.[0]
  const linked = first && repositories.find((repository) => repository.id === first.repositoryId)
  return linked && linked.kind !== 'scratch' ? linked : primary
}
export function projectIcon(repository: Repository | undefined) {
  return repository?.iconOverride ?? repository?.discoveredIcon
}
const projectColors = [
  '#7c3aed',
  '#2563eb',
  '#008577',
  '#e11d48',
  '#9333ea',
  '#007dbc',
  '#c026d3',
  '#b85c00',
  '#00865b',
  '#d81b60',
] as const
/** Git identity keeps the same project colour across independently added checkouts. */
export function projectIconColor(repository: Repository | undefined) {
  if (!repository) return projectColors[0]
  let hash = 2166136261
  for (const char of repository.gitIdentity ?? repository.id)
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return projectColors[(hash >>> 0) % projectColors.length]
}
export function projectIconInitials(repository: Repository | undefined, fallbackName = 'P') {
  const name = repository?.gitIdentity?.split('/').pop() || repository?.name || fallbackName
  return name.slice(0, 2).toUpperCase()
}
export type Task = Schema.Schema.Type<typeof taskSchema>
export type ChangedFile = Schema.Schema.Type<typeof fileSchema>
export type ChatMessage = Schema.Schema.Type<typeof messageSchema>
export type Automation = Schema.Schema.Type<typeof automationSchema>
export type AutomationData = Schema.Schema.Type<typeof nodeDataSchema>
export type AutomationNode = Schema.Schema.Type<typeof flowNodeSchema>
export type Workspace = Schema.Schema.Type<typeof workspaceSchema>
export type TaskTurn = Schema.Schema.Type<typeof turnSchema>

/** Message and turn counts, from either representation. */
export function taskHistoryCounts(task: Task | TaskSummary) {
  return 'history' in task
    ? { messages: task.history.messages, turns: task.history.turns ?? 0 }
    : { messages: task.messages.length, turns: task.turns?.length ?? 0 }
}
/** The newest turn, from either representation. A summary's turn has no checkpoint. */
export function latestTaskTurn(task: Task): TaskTurn | undefined
export function latestTaskTurn(task: Task | TaskSummary): TaskTurnSummary | undefined
export function latestTaskTurn(task: Task | TaskSummary) {
  return 'history' in task ? task.history.latestTurn : task.turns?.at(-1)
}
/** Whether any user message exists, from either representation. */
export function taskHasUserMessage(task: Task | TaskSummary) {
  return 'history' in task
    ? task.history.firstUserText !== undefined
    : task.messages.some((message) => message.role === 'user')
}
/** Provider of the first turn, from either representation. */
export function firstTaskTurnProvider(task: Task | TaskSummary) {
  return 'history' in task ? task.history.firstProvider : task.turns?.[0]?.provider
}

/** Only the newest successful, idle turn can be presented as a completed task. */
export function latestCompletedTaskTurn(task: Task): TaskTurn | undefined
export function latestCompletedTaskTurn(task: Task | TaskSummary): TaskTurnSummary | undefined
export function latestCompletedTaskTurn(task: Task | TaskSummary) {
  if (taskIsWorking(task) || (task.status !== 'review' && task.status !== 'done')) return undefined
  const turn = latestTaskTurn(task)
  return turn?.status === 'completed' ? turn : undefined
}
export function hasUnviewedTaskCompletion(task: Task | TaskSummary): boolean {
  if (task.archived || task.archivedAt || task.waitingForFeedback) return false
  const turn = latestCompletedTaskTurn(task)
  return !!turn && turn.id !== task.lastViewedTurnId
}

/** Keep active work unread until its completed response has been viewed. */
export function hasUnreadTaskActivity(task: Task | TaskSummary): boolean {
  if (task.archived || task.archivedAt) return false
  return taskIsWorking(task) || hasUnviewedTaskCompletion(task)
}

/** A submitted message binds a task to its project and checkout, including queued input. */
export function canChangeTaskCheckout(task: Task | TaskSummary): boolean {
  const counts = taskHistoryCounts(task)
  return (
    task.status === 'draft' &&
    !task.checkoutLocked &&
    counts.messages === 0 &&
    !task.queue?.length &&
    !counts.turns &&
    !task.consumedMessageIds?.length &&
    !task.sessionId &&
    !task.checkoutBranch &&
    !task.pullRequest
  )
}

/** Provider selection ends with the first submitted input, independently of checkout selection. */
export function canChangeTaskProvider(task: Task | TaskSummary): boolean {
  return (
    !task.providerLock &&
    !task.checkoutLocked &&
    !taskHasUserMessage(task) &&
    !task.queue?.length &&
    !taskHistoryCounts(task).turns &&
    !task.consumedMessageIds?.length &&
    !task.sessionId &&
    task.status === 'draft'
  )
}

/** Historical execution is authoritative for tasks created before provider locks existed. */
export function lockedTaskProvider(
  task: Task | TaskSummary,
  agents: readonly Agent[],
): Agent['provider'] | undefined {
  return (
    task.harnessHandoff?.provider ??
    firstTaskTurnProvider(task) ??
    task.providerLock ??
    (canChangeTaskProvider(task) ? undefined : resolveTaskAgent(task, agents)?.provider)
  )
}
/** ACP sessions belong to one installation, even though all use the ACP adapter. */
export function lockedAcpInstallationId(
  task: Task | TaskSummary,
  agents: readonly Agent[],
): string | undefined {
  return lockedTaskProvider(task, agents) === 'acp'
    ? (resolveTaskAgent(task, agents)?.acpInstallationId ?? '')
    : undefined
}
export function resolveTaskAgent(
  task: Pick<Task, 'id' | 'agentId' | 'agentOverrides' | 'harness' | 'agentName' | 'agentIcon'>,
  agents: readonly Agent[],
): Agent | undefined {
  const base = task.harness
    ? {
        ...task.harness,
        ...(task.agentId
          ? { icon: agents.find((agent) => agent.id === task.agentId)?.icon ?? task.agentIcon }
          : {}),
        id: task.agentId || `task:${task.id}`,
        name:
          agents.find((agent) => agent.id === task.agentId)?.name ??
          (task.agentId ? task.agentName : undefined) ??
          task.harness.provider,
      }
    : agents.find((agent) => agent.id === task.agentId)
  if (!base) return undefined
  const merged = {
    ...base,
    ...task.agentOverrides,
  }
  return {
    ...merged,
    approvalPolicy: merged.approvalPolicy ?? undefined,
    sandboxMode: merged.sandboxMode ?? undefined,
    acpInstallationId: merged.acpInstallationId ?? undefined,
    serviceTier: merged.serviceTier ?? undefined,
    cyberAccessProgram: merged.cyberAccessProgram ?? undefined,
  }
}
export function defaultTaskHarness(provider: TaskHarness['provider']): TaskHarness {
  return {
    provider,
    model: '',
    reasoning: '',
    instructions: '',
    permission: provider === 'pi' ? 'read-only' : 'full-access',
    endpoint: '',
  }
}
