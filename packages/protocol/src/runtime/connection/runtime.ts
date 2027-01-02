import { linearConnectionsSchema, linearKeySourceSchema } from '../../scm/forges/linear.js'
import { managedPolicySummarySchema } from './managed-policy.js'
import {
  projectDirectorySchema,
  projectContentSearchSchema,
} from '../../scm/repositories/project-browser.js'
import { sshAddressSchema } from './ssh-address.js'
import { localCommitsSchema } from '../../scm/local-commits.js'
import { remoteDesktopSessionSchema } from '../remote-desktop.js'
import { sessionDesktopCapabilitiesSchema, sessionDesktopInfoSchema } from '../session-desktop.js'
import {
  computerUseTaskStatusSchema,
  desktopLockSummarySchema,
  lockedUseChallengeSchema,
} from '../locked-use.js'
import { peerConfigSchema, peerRelayIdentitySchema, peerRelayProviderSchema } from './peer.js'
import { scheduledThreadMoveSchema } from '../../tasks/thread-move.js'
import { projectTransferSchema } from '../../scm/repositories/project-transfer.js'
import { studioExtensionPageLinkSchema } from '../studio-extensions.js'
import { pinnedSovereignAppLinkSchema } from '../../tasks/sovereign-app.js'
import { studioToolsSchema } from '../studio-tools.js'
import { runtimeIconSchema } from './runtime-icon.js'
import { providerLaunchSchema } from './provider-launch.js'
import {
  unattendedSpendLimitOverridesSchema,
  unattendedSpendLimitSchema,
} from '../../tasks/spend-limit.js'
import { botItemSchema } from '../../tasks/bot-items.js'
import { botSuggestionSchema } from '../../tasks/bot-look-around.js'
import { botDigestConfigSchema, defaultBotDigestConfig } from '../../tasks/bot-proactivity.js'
import { botRoomSchema } from '../../tasks/bot-rooms.js'
import { botAccessRequestSchema } from '../../tasks/bot-external-trust.js'
import { threadWaitBarrierSchema } from '../../tasks/thread-barriers.js'
import { threadGroupSchema } from '../../tasks/thread-groups.js'
import { agentWidgetSchema } from '../../tasks/agent-widgets.js'
import { mdxSignalEntrySchema } from '../../conversation/presentation/mdx-signals.js'
import { terminalBrowserOpenEventSchema } from '../terminal-browser-open.js'
import {
  recordingPrivacyConfigSchema,
  defaultRecordingPrivacyConfig,
} from '../../tasks/thread-tags.js'
import { customHttpQuotaSourceSchema } from '../../usage/custom-http-quota.js'
import {
  dictationSettingsSchema,
  DEFAULT_DICTATION_HOLD_MS,
} from '../../speech/dictation-vocabulary.js'
import { workflowQuestionMetadataSchema } from '../../automation/workflow-questions.js'
import { activeSessionGrantSchema } from '../../auth/action-approvals.js'
import { hostResourcesSchema } from '../host-resources.js'
import { threadExecutionOwnerSchema } from '../../tasks/chat-terminal-handoff.js'
import { containerSandboxStatusSchema } from '../../tasks/container-sandbox.js'
import { memorySettingsSchema } from '../memory.js'
import { browserProfilesSchema, defaultBrowserProfiles } from '../previews/browser-profiles.js'
import { artifactRetentionSchema } from '../../conversation/artifacts.js'
import { repositoryOpenTargetsSchema } from '../../scm/repositories/repository-tools.js'
import { automationRunSubjectSchema } from '../../automation/run-subject.js'
export const RUNTIME_PROTOCOL_VERSION = 2
export const PAIRING_PROTOCOL_VERSION = 2
import { mutableStruct, mutableArray, isoDateTime } from '../../shared/schema.js'
import { minValue, urlSchema, refine, maxValue } from '../../shared/schema.js'
import { Schema, Effect } from 'effect'
import {
  workspaceSchema,
  providerSchema,
  taskSchema,
  taskModelSelectionSchema,
  automationReviewPromptSchema,
} from '../../workspace.js'
import { runtimeDefaultsSchema } from './runtime-setup.js'
import { pendingQuestionSchema } from '../../conversation/workflow/questions.js'
import { pendingSecureInputSchema } from '../../conversation/workflow/secure-input.js'
import { acpInstallationSchema } from '../../auth/acp-registry.js'
import { internetSetupSchema } from '../../auth/account-internet.js'
import { relaySettingsSchema } from './custom-turn.js'
export const deviceSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  createdAt: Schema.String,
  revokedAt: Schema.NullOr(Schema.String),
})
export const approvalDecisionSchema = Schema.Literals(['approve', 'session', 'always', 'deny'])
export type ApprovalDecision = Schema.Schema.Type<typeof approvalDecisionSchema>
export const approvalSchema = mutableStruct({
  id: Schema.String,
  taskId: Schema.String,
  title: Schema.String,
  detail: Schema.String,
  /** Native approval scopes offered by the provider for this request. Older runtimes omit them. */
  scopes: Schema.optional(
    mutableStruct({
      /** False when the provider offers no single-use grant. Older runtimes omit it. */
      once: Schema.optional(Schema.Boolean),
      session: Schema.Boolean,
      always: Schema.Boolean,
    }),
  ),
  /** Null means unsupported; omitted by older runtimes that only remember command rules. */
  rememberRule: Schema.optional(Schema.NullOr(Schema.Literals(['command', 'web']))),
  /** True only when the runtime caller actually applies edited approval arguments. */
  editable: Schema.optional(Schema.Boolean),
  createdAt: Schema.String,
  /** Authoritative expiration timestamp emitted by runtimes that publish approval deadlines. */
  expiresAt: Schema.optional(Schema.String),
})
/** Standalone shells share a scope without creating a synthetic thread. */
export const STUDIO_TERMINAL_SCOPE = 'studio:terminals'
/** Untrusted terminal metadata is plain, single-line text, never terminal control data. */
export const terminalTextSchema = refine(
  Schema.String,
  (value) => !/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value),
  'Expected single-line text without control or direction override characters',
)
export const terminalTitleSchema = refine(
  maxValue(minValue(terminalTextSchema, 1), 256),
  (value) => value.trim().length > 0,
  'Expected a nonempty terminal title',
)
/** Opaque within one PTY. OSC 7501 uses ':' as its field separator. */
export const terminalTurnIdPattern = /^[A-Za-z0-9_./+-]{1,128}$/
export const terminalTurnIdSchema = refine(
  terminalTextSchema,
  (id) => terminalTurnIdPattern.test(id),
  'Expected a terminal turn ID of 1 to 128 ASCII identifier characters',
)
export const terminalTurnIdHistoryLimit = 128
export const terminalTurnIdsSchema = Schema.Array(terminalTurnIdSchema).pipe(
  Schema.check(Schema.isMaxLength(terminalTurnIdHistoryLimit)),
)
export const terminalActivitySchema = mutableStruct({
  turnId: Schema.optional(terminalTurnIdSchema),
  state: Schema.Literals(['idle', 'working', 'done', 'blocked', 'error']),
  app: Schema.optional(
    Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_.+-]{1,32}$/))),
  ),
  title: Schema.optional(maxValue(terminalTextSchema, 192)),
  message: Schema.optional(maxValue(terminalTextSchema, 2048)),
  kind: Schema.optional(Schema.Literals(['permission', 'question', 'auth'])),
  progress: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      Schema.check(Schema.isLessThanOrEqualTo(100)),
    ),
  ),
})
export type TerminalActivity = typeof terminalActivitySchema.Type
export const terminalProgressSchema = mutableStruct({
  state: Schema.Literals(['normal', 'error', 'indeterminate', 'paused']),
  value: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      Schema.check(Schema.isLessThanOrEqualTo(100)),
    ),
  ),
})
export type TerminalProgress = typeof terminalProgressSchema.Type
export const terminalTurnSchema = refine(
  Schema.Number,
  (n) => Number.isSafeInteger(n) && n >= 0,
  'Expected a nonnegative safe integer',
)
export const terminalChildActivityLimit = 32
export const terminalChildIdSchema = refine(
  terminalTextSchema,
  (id) => id.length <= 128 && /^[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)*$/.test(id),
  'Expected a terminal child record ID',
)
export const terminalChildActivitySchema = mutableStruct({
  id: terminalChildIdSchema,
  activity: terminalActivitySchema,
})
export const terminalChildNoticeSchema = mutableStruct({
  terminalId: maxValue(minValue(Schema.String, 1), 200),
  state: Schema.Literals(['blocked', 'error', 'done', 'exited']),
  turn: terminalTurnSchema,
})
export const terminalSchema = mutableStruct({
  repositoryId: Schema.optional(Schema.String),
  shellId: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String),
  execution: Schema.optional(Schema.Literals(['main', 'worktree'])),
  checkoutBranch: Schema.optional(Schema.String),
  checkoutId: Schema.optional(Schema.String),
  id: Schema.String,
  taskId: Schema.String,
  title: Schema.String,
  /** Latest OSC 0/2 title; independent of an explicit user rename. */
  terminalTitle: Schema.optional(terminalTitleSchema),
  customTitle: Schema.optional(terminalTitleSchema),
  /** Explicit program activity from OSC 7501 or a supported tool lifecycle hook. */
  activity: Schema.optional(terminalActivitySchema),
  turn: Schema.optional(terminalTurnSchema),
  seenTurn: Schema.optional(terminalTurnSchema),
  seenRevision: Schema.optional(terminalTurnSchema),
  parentTerminalId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  childNotices: Schema.optional(
    maxValue(mutableArray(terminalChildNoticeSchema), terminalChildActivityLimit),
  ),
  childActivities: Schema.optional(
    maxValue(mutableArray(terminalChildActivitySchema), terminalChildActivityLimit),
  ),
  /** Native PTY foreground process; absent on hosts without foreground inspection. */
  foregroundProcess: Schema.optional(
    mutableStruct({ name: terminalTitleSchema, idle: Schema.Boolean }),
  ),
  /** Live working directory reported via OSC 7 (file:// URI). */
  cwd: Schema.optional(maxValue(terminalTextSchema, 4096)),
  /** Live progress reported via OSC 9;4 (ConEmu / Ghostty / Windows Terminal). */
  progress: Schema.optional(terminalProgressSchema),
  /** Latest standalone BEL (\x07) timestamp for terminal attention cues. */
  bellAt: Schema.optional(isoDateTime(Schema.String)),
  /** Throttled timestamp of the latest live PTY output for liveliness indicators. */
  lastOutputAt: Schema.optional(isoDateTime(Schema.String)),
  /** Live shell command execution state reported via OSC 133;C / 133;D. */
  commandRunning: Schema.optional(Schema.Boolean),
  /** Exit code of the latest shell command reported via OSC 133;D;<code>. */
  lastCommandExitCode: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isFinite()), Schema.check(Schema.isInt())),
  ),
  integrationError: Schema.optional(Schema.String),
  exited: Schema.Boolean,
  /** A retained terminal with no running process, waiting for an explicit restore. */
  dormant: Schema.optional(Schema.Boolean),
  recoveryProgram: Schema.optional(
    Schema.Literals(['codex', 'claude', 'pi', 'opencode', 'tmux', 'herdr']),
  ),
  recoveryError: Schema.optional(Schema.String),
  recoverySetup: Schema.optional(Schema.String),
  pinned: Schema.optional(Schema.Boolean),
  settledAt: Schema.optional(isoDateTime(Schema.String)),
  snoozedUntil: Schema.optional(isoDateTime(Schema.String)),
  exitCode: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
})
export const updateTerminalSchema = mutableStruct({
  /** Detach a live or retained child without ending either terminal. */
  parentTerminalId: Schema.optional(Schema.Null),
  id: maxValue(minValue(Schema.String, 1), 200),
  view: Schema.optional(
    mutableStruct({
      turn: terminalTurnSchema,
      expectedRevision: terminalTurnSchema,
      seen: Schema.Boolean,
    }),
  ),
  /** Null resumes automatic naming from the terminal title or launch name. */
  title: Schema.optional(Schema.NullOr(terminalTitleSchema)),
  pinned: Schema.optional(Schema.Boolean),
  settled: Schema.optional(Schema.Boolean),
  snoozedUntil: Schema.optional(Schema.NullOr(isoDateTime(Schema.String))),
})
/** Guard a view action with the exact completion and read revision shown to this client. */
export function terminalViewChange(session: TerminalInfo | undefined, supported?: boolean) {
  if (!supported || !session?.turn) return undefined
  return {
    turn: session.turn,
    expectedRevision: session.seenRevision ?? 0,
    seen: session.turn > (session.seenTurn ?? 0),
  }
}
export const terminalChildrenWaitSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  until: Schema.Literals(['any', 'all']),
  waitMs: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20_000 }))),
})
export const terminalChildrenResultSchema = mutableStruct({
  children: mutableArray(terminalSchema),
  ready: Schema.Boolean,
})
export type UpdateTerminal = Schema.Schema.Type<typeof updateTerminalSchema>
export const createWorkspaceTerminalSchema = mutableStruct({
  name: Schema.optional(terminalTitleSchema),
  workingDirectory: Schema.optional(maxValue(minValue(Schema.String, 1), 32768)),
  requestId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  rememberSession: Schema.optional(Schema.Boolean),
  repositoryId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  command: Schema.optional(maxValue(minValue(Schema.String, 1), 20000)),
  shellId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  execution: Schema.optional(Schema.Literals(['main', 'worktree'])),
  existingWorktreePath: Schema.optional(maxValue(minValue(Schema.String, 1), 32768)),
  worktreeBaseBranch: Schema.optional(maxValue(minValue(Schema.String, 1), 1000)),
  parentTerminalId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  sourceTerminalId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export type CreateWorkspaceTerminal = Schema.Schema.Type<typeof createWorkspaceTerminalSchema>
export const jobRunStepSchema = mutableStruct({
  queuedAt: Schema.optional(Schema.String),
  workStartedAt: Schema.optional(Schema.String),
  nodeId: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(['trigger', 'task', 'review']),
  waitsForCi: Schema.optional(Schema.Literal(true)),
  reviewPrompt: Schema.optional(automationReviewPromptSchema),
  status: Schema.Literals(['pending', 'running', 'waiting', 'completed', 'failed', 'cancelled']),
  taskId: Schema.optional(Schema.String),
  /** The isolated worker turn whose result the step recorded. */
  turnId: Schema.optional(Schema.String),
  /** Bot steps: the routine message in the Bot thread. Its turn is this step's result. */
  messageId: Schema.optional(Schema.String),
  attempt: minValue(
    Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
      ),
    ),
    0,
  ),
  startedAt: Schema.optional(Schema.String),
  finishedAt: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
})
export const jobRunFailureSchema = mutableStruct({
  attempt: Schema.Int.check(Schema.isGreaterThan(0)),
  failedAt: Schema.String,
  nodeId: Schema.optional(Schema.String),
  stepAttempt: Schema.optional(Schema.Int),
  taskId: Schema.optional(Schema.String),
  turnId: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
})
export type JobRunFailure = typeof jobRunFailureSchema.Type
export const jobRunSchema = mutableStruct({
  subject: Schema.optional(automationRunSubjectSchema),
  queuedForAdmission: Schema.optional(Schema.Literal(true)),
  waitingForStepPool: Schema.optional(Schema.String),
  pause: Schema.optional(
    mutableStruct({
      phase: Schema.Literals(['afterStep', 'paused']),
      at: Schema.String,
    }),
  ),
  reviewDecisions: Schema.optional(
    mutableArray(
      mutableStruct({
        nodeId: Schema.String,
        attempt: Schema.Number,
        allow: Schema.Boolean,
        selectedChoiceId: Schema.optional(maxValue(Schema.String, 80)),
        reason: Schema.optional(maxValue(Schema.String, 4000)),
        answeredAt: Schema.optional(Schema.String),
        answeredBy: Schema.optional(Schema.String),
        withdrawn: Schema.optional(Schema.Boolean),
      }),
    ),
  ),
  tags: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 40)), 12)),
  questionMeta: Schema.optional(workflowQuestionMetadataSchema),
  mcpEvent: Schema.optional(
    mutableStruct({
      server: Schema.String,
      name: Schema.String,
      eventId: Schema.String,
      timestamp: Schema.String,
    }),
  ),
  retryAt: Schema.optional(Schema.String),
  pipelineWait: Schema.optional(
    mutableStruct({
      url: Schema.String.check(Schema.isPattern(/^https:\/\//i)),
      until: Schema.String,
    }),
  ),
  startupRetryCount: Schema.optional(Schema.Number),
  scheduledFor: Schema.optional(Schema.String),
  scheduleTimezone: Schema.optional(Schema.String),
  outcome: Schema.optional(Schema.Literals(['unchanged'])),
  reportDeferred: Schema.optional(Schema.Boolean),
  id: Schema.String,
  automationId: Schema.String,
  status: Schema.Literals(['running', 'waiting', 'completed', 'failed', 'cancelled']),
  completedNodes: mutableArray(Schema.String),
  taskIds: mutableArray(Schema.String),
  waitingNodeId: Schema.optional(Schema.String),
  currentNodeId: Schema.optional(Schema.String),
  failedNodeId: Schema.optional(Schema.String),
  steps: Schema.optional(mutableArray(jobRunStepSchema)),
  attempt: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isFinite()))
      .pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      )
      .pipe(Schema.check(Schema.isGreaterThan(0))),
  ),
  interrupted: Schema.optional(Schema.Boolean),
  failures: Schema.optional(maxValue(mutableArray(jobRunFailureSchema), 20)),
  error: Schema.optional(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.optional(Schema.String),
  finishedAt: Schema.optional(Schema.String),
})
export const providerStatusSchema = mutableStruct({
  provider: providerSchema,
  available: Schema.Boolean,
  detail: Schema.String,
  /** Absent on older runtimes and for providers that Studio does not start as a command. */
  launch: Schema.optional(providerLaunchSchema),
})
export const peerUpgradeSchema = mutableStruct({
  id: Schema.String,
  deviceId: Schema.String,
  name: Schema.String,
  expiresAt: Schema.String,
  relay: Schema.optional(peerRelayProviderSchema),
  status: Schema.Literals(['pending', 'approved', 'denied']),
  peer: Schema.optional(peerConfigSchema),
})
export const internetStatusSchema = mutableStruct({
  origin: Schema.optional(Schema.String),
  enabled: Schema.Boolean,
  connected: Schema.Boolean,
  error: Schema.String,
  remoteMcp: Schema.optional(
    mutableStruct({
      enabled: Schema.Boolean,
      managementUrl: Schema.optional(Schema.String),
      serverUrl: Schema.optional(Schema.String),
    }),
  ),
})
export const snapshotSchema = mutableStruct({
  managedPolicy: Schema.optional(managedPolicySummarySchema),
  olderSettled: Schema.optional(
    mutableStruct({
      /** Logical identities of omitted roots, for exact counts across replicas and connection aliases. */
      threadKeys: Schema.optional(mutableArray(Schema.String)),
      limit: Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isBetween({ minimum: 1, maximum: 100000 })),
      ),
      omitted: Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
    }),
  ),
  internet: Schema.optional(internetStatusSchema),
  internetSetupSupported: Schema.optional(Schema.Boolean),
  relaySettings: Schema.optional(relaySettingsSchema),
  relaySetupSupported: Schema.optional(Schema.Boolean),
  peerUpgradeSupported: Schema.optional(Schema.Boolean),
  /** Tokens from QR pairing are accepted on the advertised LAN/VPN HTTP addresses. */
  peerLocalNetworkSupported: Schema.optional(Schema.Literal(true)),
  remoteDesktopEnabled: Schema.optional(Schema.Boolean),
  remoteDesktopSession: Schema.optional(Schema.NullOr(remoteDesktopSessionSchema)),
  remoteDesktopStreamSupported: Schema.optional(Schema.Literal(true)),
  remoteDesktopMultiDisplaySupported: Schema.optional(Schema.Boolean),
  desktopPhoneLayoutSupported: Schema.optional(Schema.Boolean),
  terminalExportBufferSupported: Schema.optional(Schema.Boolean),
  terminalExportRangeSupported: Schema.optional(Schema.Literal(true)),
  terminalSearchOptionsSupported: Schema.optional(Schema.Literal(true)),
  projectContentSearchOptionsSupported: Schema.optional(Schema.Literal(true)),
  inboxStateSyncSupported: Schema.optional(Schema.Boolean),
  threadHandoffSupported: Schema.optional(Schema.Boolean),
  appearanceSyncSupported: Schema.optional(Schema.Boolean),
  /** Computer-wide web approval rule, derived from its persisted preferences. */
  allowWebRequests: Schema.optional(Schema.Boolean),
  studioTools: Schema.optional(studioToolsSchema),
  studioPeerRegistrationEnabled: Schema.optional(Schema.Boolean),
  artifactsEnabled: Schema.optional(Schema.Boolean),
  codeReviewsEnabled: Schema.optional(Schema.Boolean),
  autoProjectSelectionEnabled: Schema.optional(Schema.Boolean),
  smartModelSelectionEnabled: Schema.optional(Schema.Boolean),
  autoProjectModelSelection: Schema.optional(taskModelSelectionSchema),
  scopedAgentsSupported: Schema.optional(Schema.Boolean),
  harnessInstructionsSupported: Schema.optional(Schema.Boolean),
  permissionPolicySupported: Schema.optional(Schema.Boolean),
  subagentPermissionMetadataSupported: Schema.optional(Schema.Boolean),
  secretReferencesSupported: Schema.optional(Schema.Boolean),
  databaseSpaceRecoverySupported: Schema.optional(Schema.Literal(true)),
  selectedWorkingChangeSupported: Schema.optional(Schema.Literal(true)),
  selectedCheckoutDiffSupported: Schema.optional(Schema.Literal(true)),
  savedCheckpointPreviewSupported: Schema.optional(Schema.Literal(true)),
  /** File preview endpoints accept `patchOnly: true` for fast unified patches up to 2 MB per side. */
  fastPatchPreviewSupported: Schema.optional(Schema.Literal(true)),
  checkoutChangesRevisionSupported: Schema.optional(Schema.Literal(true)),
  secretReferenceCheckSupported: Schema.optional(Schema.Literal(true)),
  workspaceReconciliationSupported: Schema.optional(Schema.Boolean),
  taskListUndoSupported: Schema.optional(Schema.Literal(true)),
  attachmentPreparationSupported: Schema.optional(Schema.Literal(true)),
  serverFileUploadsSupported: Schema.optional(Schema.Literal(true)),
  queueRestoreReceiptsSupported: Schema.optional(Schema.Literal(true)),
  /** Prepared queue restores accept and compare `expectedPlan` and `expectedDraftPlan`. */
  queueTemplatesSupported: Schema.optional(Schema.Literal(true)),
  queueRestorePlanSupported: Schema.optional(Schema.Literal(true)),
  queueSendNowSupported: Schema.optional(Schema.Literal(true)),
  /** A queued message waits for review if its turn would start with more access. */
  queueAccessReviewSupported: Schema.optional(Schema.Literal(true)),
  checkedDraftMoveSupported: Schema.optional(Schema.Literal(true)),
  threadServersSupported: Schema.optional(Schema.Boolean),
  workspaceRoutingSelectionsSupported: Schema.optional(Schema.Literal(true)),
  terminalRecoverySupported: Schema.optional(Schema.Boolean),
  terminalLiveRecoverySupported: Schema.optional(Schema.Literal(true)),
  terminalScreenSupported: Schema.optional(Schema.Literal(true)),
  terminalChildrenSupported: Schema.optional(Schema.Literal(true)),
  terminalTurnsSupported: Schema.optional(Schema.Literal(true)),
  terminalTurnIdsSupported: Schema.optional(Schema.Literal(true)),
  terminalActivityWaitSupported: Schema.optional(Schema.Literal(true)),
  workspaceTerminalLaunchOptionsSupported: Schema.optional(Schema.Literal(true)),
  workspaceTerminalRequestIdSupported: Schema.optional(Schema.Literal(true)),
  settingsScopesSupported: Schema.optional(Schema.Boolean),
  preferenceCompareSupported: Schema.optional(Schema.Literal(true)),
  resetCreditPreviewSupported: Schema.optional(Schema.Literal(true)),
  stateReplicationVersion: Schema.optional(Schema.Literal(1)),
  threadReplicationVersion: Schema.optional(Schema.Literal(1)),
  worktreeDeletionOverrideSupported: Schema.optional(Schema.Boolean),
  threadBehaviorSupported: Schema.optional(Schema.Boolean),
  fullTurnSettingsSupported: Schema.optional(Schema.Boolean),
  promptSuggestionsEnabled: Schema.optional(Schema.Boolean),
  runtimeDictationSupported: Schema.optional(Schema.Boolean),
  textGeneratorsSupported: Schema.optional(Schema.Boolean),
  titleCustomInstructionsSupported: Schema.optional(Schema.Boolean),
  modelMentionsSupported: Schema.optional(Schema.Boolean),
  progressiveModelMentionsSupported: Schema.optional(Schema.Boolean),
  modelMentionReasoningSupported: Schema.optional(Schema.Boolean),
  nativeSkillMentionsSupported: Schema.optional(Schema.Boolean),
  antigravitySkillMentionsSupported: Schema.optional(Schema.Literal(true)),
  documentAttachmentPreviewSupported: Schema.optional(Schema.Boolean),
  /** Messages and queue edits accept `plan`, enforced as a read-only turn. */
  planModeSupported: Schema.optional(Schema.Literal(true)),
  queuedTurnSettingsSupported: Schema.optional(Schema.Boolean),
  promptQueueStagingSupported: Schema.optional(Schema.Boolean),
  retryUsesCurrentFiles: Schema.optional(Schema.Boolean),
  terminalWorkspaceToolsSupported: Schema.optional(Schema.Boolean),
  /** Automatic additions can preserve a pause made by another client. */
  queuePausePreservationSupported: Schema.optional(Schema.Literal(true)),
  stoppedChildResumeSupported: Schema.optional(Schema.Literal(true)),
  /** Send one composer message immediately while leaving the queue paused. */
  directMessageSupported: Schema.optional(Schema.Literal(true)),
  /** First title and automatic project selection travel with the durable send. */
  messageSetupSupported: Schema.optional(Schema.Literal(true)),
  messageObservationsSupported: Schema.optional(Schema.Literal(true)),
  draftTextSyncSupported: Schema.optional(Schema.Literal(true)),
  draftSyncSendSupported: Schema.optional(Schema.Literal(true)),
  messageDraftIdentitySupported: Schema.optional(Schema.Literal(true)),
  /** The first `/api/tasks/message` can carry its unsent draft as `createTask`. */
  threadStartSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/tasks/search` applies `scope` (project and archive) before its message-hit limit. */
  taskSearchScopeSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/bots/*`, `Task.bot`, bot memory and automation Bot steps. */
  botsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/bots/wakeup/*`, `Bot.wakeups` and the `bot_wakeup` agent tool. */
  botWakeupsSupported: Schema.optional(Schema.Literal(true)),
  /** Dedicated `/api/bots/wakeup/toggle` & `/api/bots/wakeup/snooze`, quiet hours, signal-gated wake-ups, skip-if-busy, and recent run history. */
  botWakeupControlsSupported: Schema.optional(Schema.Literal(true)),
  /** Integration-aware Bot auto-wake & Look Around (connected MCPs, mail/connectors, server updates, and Bot instructions). */
  botIntegrationWakeupsSupported: Schema.optional(Schema.Literal(true)),
  /** Unified Attention & Triage Inbox projection across Bot Home and Activity Center. */
  attentionInboxSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/bot-items/*`, Bot Work Items, auto-wait reconciliation, and `bot_item` agent tool. */
  botItemsSupported: Schema.optional(Schema.Literal(true)),
  /** v2 Bot templates (27 curated report-first templates with starter skills & paused routines). */
  botTemplatesV2Supported: Schema.optional(Schema.Literal(true)),
  /** `/api/bots/create` accepts optional initial `resources` (such as imported skills). */
  botCreateResourcesSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/bots/import/*` safe local Bot importer with secret refusal and incremental update. */
  botImportSupported: Schema.optional(Schema.Literal(true)),
  /** Runtime-enforced read-only Look Around mode, `bot_suggest`, and Suggestions in Bot Home. */
  botLookAroundSupported: Schema.optional(Schema.Literal(true)),
  /** Proactive suggestions emitted by Bots on this computer. */
  botSuggestions: Schema.optional(mutableArray(botSuggestionSchema)),
  /** Active `@Bot` handoff actions and owner-only Cross-Computer Bot Rooms (desktop, web & mobile posting). */
  botMentionHandoffSupported: Schema.optional(Schema.Literal(true)),
  botRoomsSupported: Schema.optional(Schema.Literal(true)),
  botRooms: Schema.optional(mutableArray(botRoomSchema)),
  /** Local-first external connectors (Slack Socket Mode, Google Direct, polling, signed LAN/VPN webhooks, WhatsApp/Signal local) & "Who can ask". */
  localConnectorsSupported: Schema.optional(Schema.Literal(true)),
  /** Detailed manual poll reports and review of one retained message without a sender grant. */
  connectorDeliveryReportSupported: Schema.optional(Schema.Literal(true)),
  connectorReviewSupported: Schema.optional(Schema.Literal(true)),
  localMessagingConnectorsSupported: Schema.optional(Schema.Literal(true)),
  /** WebSocket-to-loopback TCP preview tunnels (`/ws/preview-tunnel`) for remote localhost port forwarding. */
  previewTunnelSupported: Schema.optional(Schema.Literal(true)),
  /** Resolve localhost against both loopback families on the serving computer. */
  previewTunnelLocalhostSupported: Schema.optional(Schema.Literal(true)),
  /** Credential-isolating local MCP gateway (`/api/mcp/up/:id`) and Claude/Codex MCP config importer. */
  mcpGatewaySupported: Schema.optional(Schema.Literal(true)),
  /** Automatic quiet `/compact` while prompt cache is warm after continuing scheduled Claude runs. */
  warmCacheCompactionSupported: Schema.optional(Schema.Literal(true)),
  /** Proactive Chief-of-Staff digest, Useful/Not useful suggestion feedback, and read-only condition dry-runs. */
  botDigestSupported: Schema.optional(Schema.Literal(true)),
  /** Structured reply-to and inline quote citations from assistant replies and proposed plans. */
  messageCitationsSupported: Schema.optional(Schema.Literal(true)),
  /** Automatic provider account failover on interactive PTY terminals when hitting usage limits. */
  terminalAccountFailoverSupported: Schema.optional(Schema.Literal(true)),
  /** Live CPU/RAM/disk pressure sampling and agent load awareness. */
  hostResourcesSupported: Schema.optional(Schema.Literal(true)),
  hostResources: Schema.optional(hostResourcesSchema),
  /** Pending next-turn provider/model switching on regular coding threads (in addition to Bots). */
  threadPendingHarnessSupported: Schema.optional(Schema.Literal(true)),
  /** Human Take control / Hand back toggle on agent-driven browser tabs. */
  browserTakeoverSupported: Schema.optional(Schema.Literal(true)),
  /** Browser & desktop human takeovers stay paused across viewer disconnect until explicit hand-back. */
  browserTakeoverExplicitHandbackSupported: Schema.optional(Schema.Literal(true)),
  /** Active human browser takeovers synced across all paired devices. */
  browserTakeovers: Schema.optional(
    mutableArray(
      mutableStruct({
        resourceId: Schema.String,
        deviceId: Schema.String,
        reason: Schema.optional(Schema.String),
        takenAt: Schema.String,
      }),
    ),
  ),
  /** Expanded local browser bookmarks and history import alongside cookies. */
  browserHistoryImportSupported: Schema.optional(Schema.Literal(true)),
  browserTransferSupported: Schema.optional(Schema.Literal(true)),
  browserBookmarkSyncSupported: Schema.optional(Schema.Literal(true)),
  browserPinnedTabsSyncSupported: Schema.optional(Schema.Literal(true)),
  /** Cross-project / cross-computer pinnable thread groups. */
  threadGroupsSupported: Schema.optional(Schema.Literal(true)),
  threadGroups: Schema.optional(mutableArray(threadGroupSchema)),
  /** Output secret scrubbing across all agent replies before persisting or broadcasting. */
  secretScrubbingSupported: Schema.optional(Schema.Literal(true)),
  /** Natural-language inline workflow builder chat on the automation canvas. */
  automationBuilderChatSupported: Schema.optional(Schema.Literal(true)),
  /** Semantic approval guardrails, human-readable approval rows, and revocable session grants. */
  actionApprovalsSupported: Schema.optional(Schema.Literal(true)),
  activeSessionGrants: Schema.optional(mutableArray(activeSessionGrantSchema)),
  /** In-place `/clear` fresh session without leaving thread/worktree + `freshSessionEachRun`. */
  inPlaceSessionClearSupported: Schema.optional(Schema.Literal(true)),
  /** MCP JSON Schema recursive `$ref` cycle sanitizer and Cloudflare/WAF bot-challenge detection. */
  mcpSchemaGuardSupported: Schema.optional(Schema.Literal(true)),
  /** Linux OOM-killer score protection for the runtime process. */
  oomProtectSupported: Schema.optional(Schema.Literal(true)),
  /** Auto-stop thread dev servers/terminals when settling a thread. */
  autoStopServersOnSettleSupported: Schema.optional(Schema.Literal(true)),
  /** Per-category context window breakdown, overflow recovery, and model-fit pre-check. */
  contextCategoriesSupported: Schema.optional(Schema.Literal(true)),
  /** Advertises `@symbol:` LSP/workspace document symbol lookup support. */
  lspSymbolsSupported: Schema.optional(Schema.Literal(true)),
  /** Visual Git Graph & inline `git blame` APIs. */
  gitGraphSupported: Schema.optional(Schema.Literal(true)),
  /** PR stack auto-merge (`includeStack`). */
  prStackAutoMergeSupported: Schema.optional(Schema.Literal(true)),
  /** Dictation vocabulary, filler cleanup, and hold-vs-tap Auto mode. */
  dictationVocabularySupported: Schema.optional(Schema.Literal(true)),
  /** Workflow question kinds, run tags, described choices, required reasons, and withdraw. */
  workflowQuestionPolishSupported: Schema.optional(Schema.Literal(true)),
  /** Promote a scratch thread into a registered project/repository without losing history. */
  scratchToProjectPromotionSupported: Schema.optional(Schema.Literal(true)),
  /** Local Telegram Bot API long-polling connector (zero public webhook). */
  telegramConnectorSupported: Schema.optional(Schema.Literal(true)),
  /** Direct API-key provider accounts with live model discovery. */
  apiKeyAccountsSupported: Schema.optional(Schema.Literal(true)),
  /** Thread tags and Recording Mode privacy filter. */
  threadTagsSupported: Schema.optional(Schema.Literal(true)),
  /** Move a conversation cleanly to another Bot. */
  botMoveConversationSupported: Schema.optional(Schema.Literal(true)),
  /** Live guest thread sharing with owner-reviewed proposed messages. */
  guestShareSupported: Schema.optional(Schema.Literal(true)),
  /** Explicit parent-child resume & unread child inbox delivery (`POST /api/tasks/resume-parent`). */
  parentChildResumeSupported: Schema.optional(Schema.Literal(true)),
  /** Compact wire ID-table interning for repeated IDs/paths. */
  wireIdTableSupported: Schema.optional(Schema.Literal(true)),
  /** `ghq`-style `<host>/<owner>/<repo>` clone layout. */
  ghqCloneLayoutSupported: Schema.optional(Schema.Literal(true)),
  /** User-hosted HTTP/HTTPS quota endpoints. */
  customHttpQuotaSupported: Schema.optional(Schema.Literal(true)),
  /** Agent-initiated scrubbed feedback approval cards. */
  agentFeedbackSupported: Schema.optional(Schema.Literal(true)),
  /** `#123` / `!123` / `@user` autocomplete, PR deep links, `/side`, GitLab MR actions, JSM comment visibility. */
  prReferencesSupported: Schema.optional(Schema.Literal(true)),
  /** Re-home scheduled routines/automations to another thread. */
  routineMoveTargetSupported: Schema.optional(Schema.Literal(true)),
  /** Zero-token pre-flight gate scripts on routines + tab snapshot diffing. */
  gateScriptsSupported: Schema.optional(Schema.Literal(true)),
  /** Preview proxy own-port/origin/sandbox hardening, git remote `--` guards, and UTF-16 output protection. */
  previewProxyHardeningSupported: Schema.optional(Schema.Literal(true)),
  /** Cache-preserving deferred MCP tool search without mutating static tools[]. */
  deferredToolSearchSupported: Schema.optional(Schema.Literal(true)),
  /** Server-verified elicitation requester identity & explicit prompt-card cancellation reasons. */
  verifiedElicitationRequesterSupported: Schema.optional(Schema.Literal(true)),
  /** Resumable failed/stopped multi-step workflows and derived run wait states. */
  workflowResumeAndWaitStateSupported: Schema.optional(Schema.Literal(true)),
  /** Code Mode self-correcting schema errors, hard timeouts, and shell truncation flag. */
  codeModeDiagnosticsSupported: Schema.optional(Schema.Literal(true)),
  /** In-place automation updates preserving state/run count + custom event sources. */
  inPlaceAutomationUpdateSupported: Schema.optional(Schema.Literal(true)),
  /** In-chat plugin/MCP search & one-click connect card. */
  inChatPluginConnectSupported: Schema.optional(Schema.Literal(true)),
  /** Multi-repo extension/skill marketplaces with isolated errors and explicit trust gates. */
  multiRepoMarketplaceSupported: Schema.optional(Schema.Literal(true)),
  /** Detached PTY 512 KiB replay ring buffer & session metadata. */
  ptyReplayRingBufferSupported: Schema.optional(Schema.Literal(true)),
  /** File-backed credential placeholders in MCP Gateway Bearer & Basic auth headers. */
  gatewayHeaderPlaceholdersSupported: Schema.optional(Schema.Literal(true)),
  /** Shared-prefix thread & Bot conversation forking. */
  conversationForkSupported: Schema.optional(Schema.Literal(true)),
  /** Auto-discovery of local Ollama/LM Studio/llama.cpp/vLLM servers. */
  localModelDiscoverySupported: Schema.optional(Schema.Literal(true)),
  /** Guardian recorded-transcript policy audit & compact turn metadata tool cards. */
  guardianTranscriptAuditSupported: Schema.optional(Schema.Literal(true)),
  /** One-click secret-redacted diagnostics export & browser-to-phone pairing handoff. */
  redactedDiagnosticsExportSupported: Schema.optional(Schema.Literal(true)),
  /** Speculative transport pre-warm & custom request headers helper. */
  customHeadersHelperSupported: Schema.optional(Schema.Literal(true)),
  /** WebSocket HTTPS_PROXY & dynamic stdio/TCP device bridge. */
  proxyBridgeSupported: Schema.optional(Schema.Literal(true)),
  /** Feishu/Lark Bot connector & normalizer. */
  larkConnectorSupported: Schema.optional(Schema.Literal(true)),
  /** Per-model skill catalog layout, WebFetch allow-list auto-skip & harness lock reason. */
  webFetchPolicyAndLayoutSupported: Schema.optional(Schema.Literal(true)),
  /** Background staged attachment uploads & send-while-uploading. */
  stagedAttachmentUploadsSupported: Schema.optional(Schema.Literal(true)),
  encryptedClipboardSupported: Schema.optional(Schema.Literal(true)),
  /** Automatic paired-device sync key endpoint for zero-passphrase clipboard, bookmark, group & pin sync. */
  deviceSyncKeySupported: Schema.optional(Schema.Literal(true)),
  quickAiStreamSupported: Schema.optional(Schema.Literal(true)),
  launcherOcrSupported: Schema.optional(Schema.Literal(true)),
  quickAiSupported: Schema.optional(Schema.Literal(true)),
  launcherEvidenceSupported: Schema.optional(Schema.Literal(true)),
  /** Editable/checked parameter values on tool approval cards & smart approval timeout. */
  editableApprovalArgsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/approvals/edit-decide` accepts `applyDecision: true` to record edits and decide atomically. */
  atomicEditApproveSupported: Schema.optional(Schema.Literal(true)),
  /** Selective rewind compaction ("Summarize up to/from here") & queued /compact. */
  selectiveCompactionSupported: Schema.optional(Schema.Literal(true)),
  /** Rich question metadata (recommended flag, per-question context, voice language). */
  questionRichMetadataSupported: Schema.optional(Schema.Literal(true)),
  /** Terminal scrollback export into searchable viewer buffer. */
  terminalScrollbackExportSupported: Schema.optional(Schema.Literal(true)),
  /** Browser Workspace WebMCP (`navigator.modelContext`) page-tool bridge & highlight clips. */
  browserWebMcpSupported: Schema.optional(Schema.Literal(true)),
  /** Dual-model Orchestrator role pairing (Planner + Fast/Local Executor). */
  dualModelOrchestratorSupported: Schema.optional(Schema.Literal(true)),
  /** Scriptable Dynamic Workflows (`/run-workflow`) on Code Mode sandbox. */
  dynamicWorkflowsSupported: Schema.optional(Schema.Literal(true)),
  /** Shared-Board Agent Swarms (`/swarm`) with @mention wakeups & live model swap. */
  swarmsSupported: Schema.optional(Schema.Literal(true)),
  /** Preserved failed subagent worktrees, child wakeups, and container sandbox reuse. */
  subagentRecoveryAndSandboxReuseSupported: Schema.optional(Schema.Literal(true)),
  /** Bot Asks Ledger with waiting -> answered -> delivered receipts & automation run summaries. */
  botAsksLedgerSupported: Schema.optional(Schema.Literal(true)),
  /** Declarative trust-gated supervised Sidecars (`sidecar.json`) & loopback event ingestion. */
  sidecarsSupported: Schema.optional(Schema.Literal(true)),
  /** Host-wide "About me" & global agent rules, local neural TTS, and audit trail CSV export. */
  hostProfileAndAuditExportSupported: Schema.optional(Schema.Literal(true)),
  /** Remote MCP connection pooling across open threads/directories & instant re-auth recovery. */
  mcpConnectionPoolingSupported: Schema.optional(Schema.Literal(true)),
  /** Prompt-cache-preserving lazy subdirectory instructions (`AGENTS.md`/`CLAUDE.md`). */
  lazySubdirInstructionsSupported: Schema.optional(Schema.Literal(true)),
  /** ACP `session/fork`, active-run info, secret MCP headers & `models.dev` catalog metadata. */
  acpForkAndModelCatalogSupported: Schema.optional(Schema.Literal(true)),
  /** Enriched lifecycle hooks (`model`, `context_window_size`), exit-code-2 feedback & `/hooks`. */
  managedHooksSupported: Schema.optional(Schema.Literal(true)),
  /** Strict `plugin.use` supply-chain allowlist resolving npm aliases & exact Git/URL rules. */
  strictPluginSourcePolicySupported: Schema.optional(Schema.Literal(true)),
  /** Carried-turn restart recovery & resumable `lastSeenEventId` event cursor. */
  carriedTurnRecoverySupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in local HTTP OpenTelemetry (OTLP) trace & log export + mTLS / per-OS sandbox rules. */
  otlpExportSupported: Schema.optional(Schema.Literal(true)),
  /** Hunk-level Git staging/unstaging (`git apply --cached`) and staged-only commit mode. */
  hunkStagingSupported: Schema.optional(Schema.Literal(true)),
  /** 2-click head-SHA-guarded Pull Request approval from the PR header. */
  prQuickApproveSupported: Schema.optional(Schema.Literal(true)),
  /** Ephemeral active-viewer presence lease suppressing mobile push while viewing on desktop/web. */
  activeViewerPresenceSupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in `notifyOnCompletion` durable wake-ups for peer/cross-computer `studio_threads` launches. */
  threadLaunchNotifySupported: Schema.optional(Schema.Literal(true)),
  /** Reasoning-budget exhaustion warnings and native ACP mid-turn follow-up delivery. */
  acpMidTurnSteerSupported: Schema.optional(Schema.Literal(true)),
  /** OSC 133 terminal command-block extraction, scrollback search, and output-to-thread actions. */
  terminalCommandBlocksSupported: Schema.optional(Schema.Literal(true)),
  /** Live terminal OSC 7 CWD, OSC 9;4 progress, OSC 133 command state, BEL attention, and OSC 7501 capability negotiation. */
  terminalLivelinessSupported: Schema.optional(Schema.Literal(true)),
  /** Browser stop-loading command, numeric loadProgress milestones, audible state, and live agentPointer events. */
  browserLivelinessSupported: Schema.optional(Schema.Literal(true)),
  /** Native ACP `session/rewind`, `session/delete`, `logout`, quota URLs, and `_meta` passthrough. */
  acpRewindAndLifecycleSupported: Schema.optional(Schema.Literal(true)),
  /** Local cursor-glided, dead-time-trimmed shareable agent browser clips. */
  browserSmartClipsSupported: Schema.optional(Schema.Literal(true)),
  /** Chunked >5 min local/runtime voice dictation streaming. */
  chunkedDictationSupported: Schema.optional(Schema.Literal(true)),
  /** Paginated full-session thread media filmstrip index (`/api/tasks/media`). */
  threadMediaIndexSupported: Schema.optional(Schema.Literal(true)),
  /** Live runtime execution for Swarms, Dynamic Workflows, and reversible Selective Compaction. */
  liveSwarmExecutionSupported: Schema.optional(Schema.Literal(true)),
  /** Side-by-side worktree comparison and checkpoint-guarded per-file/hunk cherry-picking. */
  worktreeCherryPickSupported: Schema.optional(Schema.Literal(true)),
  /** Launch a clean follow-up thread sharing an existing worktree checkout. */
  sharedWorktreeThreadSupported: Schema.optional(Schema.Literal(true)),
  /** Durable multi-thread Wait Barriers ("wait for threads to reach state → start/send prompt") + MCP tool. */
  threadBarriersSupported: Schema.optional(Schema.Literal(true)),
  /** Explicit reversible linking of normal threads as subthreads under a parent thread + `thread_grouping` MCP tool. */
  threadParentLinkingSupported: Schema.optional(Schema.Literal(true)),
  /** Token-efficient MCP tool suite (`code_intel`, `verify_run`, `git_context`, `forge_work`, `doc_extract`, `semantic_search`, etc.). */
  mcpEfficiencyToolsSupported: Schema.optional(Schema.Literal(true)),
  /** MCP Gateway upstream tool allowlisting, schema slimming, and large-response retention. */
  mcpGatewaySchemaPruningSupported: Schema.optional(Schema.Literal(true)),
  /** Mid-thread harness switch, visual point-and-fix bridge, thread distill/evals, compute offload, mobile triage deck, and worktree merge train. */
  leapfrogFeaturesSupported: Schema.optional(Schema.Literal(true)),
  /** Zero-token Bot signal gate, Scout/Closer routing, Autonomy Ladder, Calibration Scorecard, World-State Memory, Typed Handoffs, 24h Dry-Run, and smart Bot thread adoption. */
  smartBotsSupported: Schema.optional(Schema.Literal(true)),
  botExternalTrustSupported: Schema.optional(Schema.Literal(true)),
  botAccessRequests: Schema.optional(mutableArray(botAccessRequestSchema)),
  /** Agent- and human-updated live milestone checkpoints on threads (`task_checkpoint`). */
  taskCheckpointsSupported: Schema.optional(Schema.Literal(true)),
  /** WebSocket sync progress frames while slow snapshot projections are building. */
  syncProgressSupported: Schema.optional(Schema.Literal(true)),
  /** Active Bot Work Items owned by Bots on this computer. */
  botItems: Schema.optional(mutableArray(botItemSchema)),
  /** `/api/tasks/race` and `/api/tasks/race/pick` parallel Best-of-N worktree races. */
  modelRaceSupported: Schema.optional(Schema.Literal(true)),
  modelRaceAutoComparisonSupported: Schema.optional(Schema.Literal(true)),
  modelRaceComparisonSupported: Schema.optional(Schema.Literal(true)),
  checkpointPythonSupported: Schema.optional(Schema.Literal(true)),
  checkpointDiagnosisSupported: Schema.optional(Schema.Literal(true)),
  pairedCheckpointCheckSupported: Schema.optional(Schema.Literal(true)),
  engineeringTeamSupported: Schema.optional(Schema.Literal(true)),
  checkpointAuditSupported: Schema.optional(Schema.Literal(true)),
  checkpointAppSupported: Schema.optional(Schema.Literal(true)),
  checkpointReviewSupported: Schema.optional(Schema.Literal(true)),
  modelScorecardEvidenceSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/tasks/race/pick` supports `removeWorktrees` cleanup and race tasks persist `raceId`/`raceLabel`. */
  modelRaceWorktreeCleanupSupported: Schema.optional(Schema.Literal(true)),
  /** Progressive MCP tool discovery (`compactAgentTools` preference). */
  compactAgentToolsSupported: Schema.optional(Schema.Literal(true)),
  compactAgentToolsEnabled: Schema.optional(Schema.Boolean),
  /** Safe bounded discovery of local Git repos in standard home project folders. */
  localRepoDiscoverySupported: Schema.optional(Schema.Literal(true)),
  /** Direct human-triggered subagent launch from the thread Agents panel. */
  manualSubagentSpawnSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/tasks/worker-progress` reads a worker's last activity without a model turn. */
  workerProgressSupported: Schema.optional(Schema.Literal(true)),
  /** Local same-repo subagents can run inside their own isolated Git worktree. */
  localSubagentWorktreeSupported: Schema.optional(Schema.Literal(true)),
  /** Loopback in-process Streamable HTTP MCP endpoint (`/api/agent-tools/mcp`) available. */
  inProcessAgentToolsMcp: Schema.optional(Schema.Literal(true)),
  botMentionAutoRunSupported: Schema.optional(Schema.Literal(true)),
  /** The runtime accepts a dedicated desktop preference on /api/bots/update. */
  botDesktopSupported: Schema.optional(Schema.Literal(true)),
  /** Direct start/stop/restart, idle countdown/extend, App Center apply/inspect, transfer, telemetry, image refresh, Chrome reset, archive export. */
  botDesktopLifecycleSupported: Schema.optional(Schema.Literal(true)),
  botOrchestratorSupported: Schema.optional(Schema.Literal(true)),
  /** Preflight compatibility check and cross-computer thread supervision for Bot Orchestrator. */
  orchestratorPreflightSupported: Schema.optional(Schema.Literal(true)),
  /** Thread-native Directors (`task.captain`, `/api/tasks/captain`, Crew Rules, Crew cockpit). */
  captainsSupported: Schema.optional(Schema.Literal(true)),
  /** Director Watching subscriptions, remote secure input relay, and headless peer grants. */
  captainAttachSupported: Schema.optional(Schema.Literal(true)),
  directorV2Supported: Schema.optional(Schema.Literal(true)),
  directorTakeoverSupported: Schema.optional(Schema.Literal(true)),
  /** Live Wait Barrier summaries streamed inside workspace snapshots. */
  threadBarrierSnapshotsSupported: Schema.optional(Schema.Literal(true)),
  activeBarriers: Schema.optional(mutableArray(threadWaitBarrierSchema)),
  /** Locked-Device Cua guided self-test and panic relock support. */
  lockedUseSelfTestSupported: Schema.optional(Schema.Literal(true)),
  panicRelockPauseAllAgentsSupported: Schema.optional(Schema.Literal(true)),
  /** Unload resident local Whisper speech model from memory (`POST /api/dictation/unload`). */
  dictationUnloadSupported: Schema.optional(Schema.Literal(true)),
  /** Direct M4A (`audio/mp4`) remote dictation upload without client WAV re-encoding. */
  dictationM4aSupported: Schema.optional(Schema.Literal(true)),
  /** Streaming PCM remote dictation with live interim preview (`/api/dictation/stream/*`). */
  runtimeDictationLivePreviewSupported: Schema.optional(Schema.Literal(true)),
  /** Storage breakdown and opt-in aged tool-call payload pruner. */
  storageCleanupSupported: Schema.optional(Schema.Literal(true)),
  /** Self-hosted Bitbucket Data Center REST 1.0 forge adapter. */
  bitbucketDataCenterSupported: Schema.optional(Schema.Literal(true)),
  /** Reassign idle threads between projects directly from the project picker. */
  threadProjectMoveSupported: Schema.optional(Schema.Literal(true)),
  /** Portable gzip-compressed `.dovo-thread.gz` thread export and viewer support. */
  compressedThreadArchiveSupported: Schema.optional(Schema.Literal(true)),
  /** Central Guest Links listing and revocation across threads. */
  sharedLinksManagerSupported: Schema.optional(Schema.Literal(true)),
  /** Local Usage Wrapped and per-project spend breakdown endpoints. */
  usageWrappedSupported: Schema.optional(Schema.Literal(true)),
  /** Local read-aloud voice selector and Codex sound clip playback. */
  readAloudVoicesSupported: Schema.optional(Schema.Literal(true)),
  browserViewerControlSupported: Schema.optional(Schema.Literal(true)),
  launchInstalledSupported: Schema.optional(Schema.Literal(true)),
  webhookHistorySupported: Schema.optional(Schema.Literal(true)),
  gitUpstreamStatusSupported: Schema.optional(Schema.Literal(true)),
  botDesktopAppsSupported: Schema.optional(Schema.Literal(true)),
  projectFilePagingSupported: Schema.optional(Schema.Literal(true)),
  projectRtfPreviewSupported: Schema.optional(Schema.Literal(true)),
  studioDataSourcesSupported: Schema.optional(Schema.Literal(true)),
  studioSourcePoliciesSupported: Schema.optional(Schema.Literal(true)),
  githubPullRevisionComparisonSupported: Schema.optional(Schema.Literal(true)),
  githubPullArtifactsSupported: Schema.optional(Schema.Literal(true)),
  githubPipelineComparisonSupported: Schema.optional(Schema.Literal(true)),
  dashboardSaveReceiptsSupported: Schema.optional(Schema.Literal(true)),
  dashboardsSupported: Schema.optional(Schema.Literal(true)),
  studioExtensionCustomPropsSupported: Schema.optional(Schema.Literal(true)),
  studioExtensionAppViewsSupported: Schema.optional(Schema.Literal(true)),
  studioExtensionComponentVersion: Schema.optional(Schema.Literal(1)),
  studioExtensionPinnedPages: Schema.optional(mutableArray(studioExtensionPageLinkSchema)),
  studioExtensionMarketplaceSupported: Schema.optional(Schema.Literal(true)),
  studioExtensionsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/agents/plugins`: GitHub plugin marketplaces for Claude Code and Codex. */
  harnessPluginsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/agents/mcp/oauth` and `McpServer.oauth` for outbound MCP sign-in. */
  mcpOAuthSupported: Schema.optional(Schema.Literal(true)),
  threadMcpOAuthSupported: Schema.optional(Schema.Literal(true)),
  linkedThreadReadSupported: Schema.optional(Schema.Literal(true)),
  studioExtensionsRevision: Schema.optional(Schema.Number),
  botBackupSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/repositories/trust-ledger` + revoke for cross-device rule management. */
  trustLedgerSupported: Schema.optional(Schema.Literal(true)),
  /** Unified new-project creation (`source: 'new'`), GitHub owner discovery, and folder creation in picker. */
  projectCreationSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/fleet/delta` persisted cursor feed for low-bandwidth fleet polling. */
  fleetOverviewDeltaSupported: Schema.optional(Schema.Literal(true)),
  fleetCursorSupported: Schema.optional(Schema.Literal(true)),
  /** Revision-bound Proof of Done receipts and compact inbox proof summaries. */
  revisionProofSupported: Schema.optional(Schema.Literal(true)),
  /** Claims Court per-sentence evidence underlines against exact revision checks. */
  claimEvidenceSupported: Schema.optional(Schema.Literal(true)),
  /** Revocable deny-only Precedent rules in the Trust Ledger. */
  precedentsSupported: Schema.optional(Schema.Literal(true)),
  /** Pre-emptive multi-thread ownership Treaties. */
  treatiesSupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in Tab Rewind frame buffer with correlated diagnostics. */
  browserRewindSupported: Schema.optional(Schema.Literal(true)),
  /** Signed-in browser-region live dashboard tiles & Bot triggers. */
  browserRegionTilesSupported: Schema.optional(Schema.Literal(true)),
  /** Page-scoped Response Fork scheduler for disposable browser tabs. */
  browserResponseForkSupported: Schema.optional(Schema.Literal(true)),
  /** Thread-owned Browser tab spaces with reversible archive/unarchive. */
  browserThreadSpacesSupported: Schema.optional(Schema.Literal(true)),
  /** Browser Design Mode (multi-element grab, CSS/source-map capture, draw canvas & annotation tray). */
  browserDesignModeSupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in local Chrome/Edge/Brave/Vivaldi cookie import into isolated browser profiles. */
  browserCookieImportSupported: Schema.optional(Schema.Literal(true)),
  /** Local-only AI vs. human line-level diff attribution integrated with blast-radius analysis. */
  diffAttributionSupported: Schema.optional(Schema.Literal(true)),
  /** Multi-line batched diff and Markdown review annotations that track shifted lines. */
  batchedReviewAnnotationsSupported: Schema.optional(Schema.Literal(true)),
  /** Editable CSV/TSV grid editor and interactive Jupyter notebook (.ipynb) cell viewer/diff. */
  richDataViewersSupported: Schema.optional(Schema.Literal(true)),
  /** Declarative trust-gated `dovo.yaml` repo configuration and shared worktree directories. */
  repoConfigSupported: Schema.optional(Schema.Literal(true)),
  /** First-class Multi-Repo Workspaces with atomic aligned worktrees & unified diff/PR views. */
  multiRepoWorkspacesSupported: Schema.optional(Schema.Literal(true)),
  /** Automation local shell precheck commands and opt-in worker session reuse. */
  automationPrecheckSupported: Schema.optional(Schema.Literal(true)),
  /** RFC 5545 RRULE calendar recurrences for scheduled automations. */
  automationRruleSupported: Schema.optional(Schema.Literal(true)),
  /** External secret providers (OS Keychain, 1Password CLI, AWS Secrets Manager). */
  externalSecretsSupported: Schema.optional(Schema.Literal(true)),
  /** Additional host-only external secret providers (`pass`, HashiCorp `vault`) with coalesced lookup. */
  extendedExternalSecretsSupported: Schema.optional(Schema.Literal(true)),
  /** Per-project and per-Bot unattended spend limit overrides plus zero-cost local model exemption. */
  scopedSpendLimitsSupported: Schema.optional(Schema.Literal(true)),
  /** Live container sandbox CPU/RAM/disk telemetry, full build log viewer, and one-click rebuild. */
  sandboxTelemetryAndRebuildSupported: Schema.optional(Schema.Literal(true)),
  /** Configurable backup retention caps, recovery export, restore rehearsal, and scheduled storage cleanup. */
  storageRecoveryAndScheduleSupported: Schema.optional(Schema.Literal(true)),
  /** Dead-letter queue inspection and idempotent replay for failed signed webhooks and automation runs. */
  deadLetterReplaySupported: Schema.optional(Schema.Literal(true)),
  /** Multi-account isolated auth homes (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`) & account failover. */
  providerAccountsSupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in safe idle session hibernation with deterministic `--resume`. */
  agentHibernationSupported: Schema.optional(Schema.Literal(true)),
  /** MCP Skills Discovery Protocol (`2026-07-28`) & cross-host private skill sharing. */
  mcpSkillsDiscoverySupported: Schema.optional(Schema.Literal(true)),
  /** Mutually exclusive Chat <-> Interactive Terminal (PTY) handoff. */
  chatTerminalHandoffSupported: Schema.optional(Schema.Literal(true)),
  /** Active interactive-PTY execution owners keyed by thread id (omits default structured-chat). */
  threadExecutionOwners: Schema.optional(Schema.Record(Schema.String, threadExecutionOwnerSchema)),
  /** Live Multi-Account Usage Roster across providers and paired computers. */
  usageRosterSupported: Schema.optional(Schema.Literal(true)),
  /** Guided Orca & Conductor workspace migration scanner (`POST /api/migration/scan`). */
  workspaceMigrationSupported: Schema.optional(Schema.Literal(true)),
  /** `unattendedSpendLimitUsd` preference, `Task.spendPause` and `/api/tasks/spend-limit/continue`. */
  unattendedSpendLimitSupported: Schema.optional(Schema.Literal(true)),
  /** Computer-wide unattended spend limit in USD; null when off. */
  unattendedSpendLimitUsd: Schema.optional(Schema.NullOr(Schema.Number)),
  /** `/api/problem-reports/preview` and `/start`: redacted diagnostics for a triage thread. */
  problemReportsSupported: Schema.optional(Schema.Literal(true)),
  /** Project and thread `containerSandbox` settings, sandbox badges and setup status. */
  containerSandboxSupported: Schema.optional(Schema.Literal(true)),
  containerSandbox: Schema.optional(containerSandboxStatusSchema),
  pendingBotHarnessSupported: Schema.optional(Schema.Literal(true)),
  routineJsonMonitoringSupported: Schema.optional(Schema.Literal(true)),
  routineMcpMonitoringSupported: Schema.optional(Schema.Literal(true)),
  mcpEventTriggersSupported: Schema.optional(Schema.Literal(true)),
  freezeProfilesSupported: Schema.optional(Schema.Literal(true)),
  runtimeTimingsSupported: Schema.optional(Schema.Literal(true)),
  taskEvidenceSupported: Schema.optional(Schema.Literal(true)),
  mcpActionReceiptsSupported: Schema.optional(Schema.Literal(true)),
  runAuditSupported: Schema.optional(Schema.Literal(true)),
  automationRunLookupSupported: Schema.optional(Schema.Literal(true)),
  automationRunSubjectSupported: Schema.optional(Schema.Literal(true)),
  automationExplainSupported: Schema.optional(Schema.Literal(true)),
  routineSuggestionsSupported: Schema.optional(Schema.Literal(true)),
  automationDryRunScenariosSupported: Schema.optional(Schema.Literal(true)),
  automationPipelineWaitSupported: Schema.optional(Schema.Literal(true)),
  attachmentDraftCompareSupported: Schema.optional(Schema.Boolean),
  automationRestoreSupported: Schema.optional(Schema.Literal(true)),
  automationStepInputsSupported: Schema.optional(Schema.Literal(true)),
  automationStepResultsSupported: Schema.optional(Schema.Literal(true)),
  automationStartupRetrySupported: Schema.optional(Schema.Literal(true)),
  automationConcurrencySupported: Schema.optional(Schema.Literal(true)),
  automationStepPoolsSupported: Schema.optional(Schema.Literal(true)),
  automationPauseSupported: Schema.optional(Schema.Literal(true)),
  automationReviewPromptSupported: Schema.optional(Schema.Literal(true)),
  linkedCheckoutTemplatesSupported: Schema.optional(Schema.Literal(true)),
  browserTimezoneSupported: Schema.optional(Schema.Literal(true)),
  browserFindSupported: Schema.optional(Schema.Literal(true)),
  browserCertificatesSupported: Schema.optional(Schema.Literal(true)),
  browserIdleCloseSupported: Schema.optional(Schema.Literal(true)),
  studioBrowserStreamSupported: Schema.optional(Schema.Literal(true)),
  recentHistorySupported: Schema.optional(Schema.Literal(true)),
  localBrowserPreviewSupported: Schema.optional(Schema.Literal(true)),
  linearKeySource: Schema.optional(linearKeySourceSchema),
  linearConnections: Schema.optional(linearConnectionsSchema),
  linearIssuesSupported: Schema.optional(Schema.Literal(true)),
  linearIssueActionsSupported: Schema.optional(Schema.Literal(true)),
  /** Copy-on-Write worktree cloning and standby worktree preferences. */
  worktreeCowSupported: Schema.optional(Schema.Literal(true)),
  /** Runtime supports the reversible `enableWorktreeCopyOnWrite` preference and filesystem CoW capability reporting. */
  worktreeCopyOnWriteSupported: Schema.optional(Schema.Literal(true)),
  /** Projects located on a different filesystem volume than the configured worktrees folder, plus detected CoW capability. */
  worktreeCowStatus: Schema.optional(
    mutableStruct({
      mismatchedProjects: mutableArray(Schema.String),
      supported: Schema.optional(Schema.Boolean),
      method: Schema.optional(Schema.Literals(['apfs', 'reflink', 'none'])),
      reason: Schema.optional(Schema.String),
    }),
  ),
  /** Multi-step ordered backup failover chains (`backupAgentIds`) on projects and Bots. */
  orderedBackupChainSupported: Schema.optional(Schema.Literal(true)),
  sparseWorktreesSupported: Schema.optional(Schema.Literal(true)),
  githubEventStreamsSupported: Schema.optional(Schema.Literal(true)),
  pullFileLoadingSupported: Schema.optional(Schema.Literal(true)),
  usageRetentionSupported: Schema.optional(Schema.Literal(true)),
  /** `POST /api/jobs/dry-run` evaluates a flow with sample data and runs no external steps. */
  automationDryRunSupported: Schema.optional(Schema.Literal(true)),
  offlineNodeTriageSupported: Schema.optional(Schema.Literal(true)),
  automationFailureForkSupported: Schema.optional(Schema.Literal(true)),
  automationReplaySupported: Schema.optional(Schema.Literal(true)),
  /** `/api/jobs/provenance`, routine change sources and `routineChange` in run audits. */
  routineProvenanceSupported: Schema.optional(Schema.Literal(true)),
  routineRunProvenanceSupported: Schema.optional(Schema.Literal(true)),
  questionDraftReuseSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/scm/pulls/comment` accepts `submissionId`, and `/api/scm/pulls/comment-status` reports it. */
  pullCommentReceiptsSupported: Schema.optional(Schema.Literal(true)),
  problemReportTimelineSupported: Schema.optional(Schema.Literal(true)),
  routineFindingGroupsSupported: Schema.optional(Schema.Literal(true)),
  /** `Task.bot.resources` and `/api/bots/update` `resources`. */
  botResourcesSupported: Schema.optional(Schema.Literal(true)),
  botInvocationResourcesSupported: Schema.optional(Schema.Literal(true)),
  botAvatarsSupported: Schema.optional(Schema.Literal(true)),
  botAvatarHarnessSelectionSupported: Schema.optional(Schema.Literal(true)),
  botMemoryReviewSupported: Schema.optional(Schema.Literal(true)),
  botMemoryVersionsSupported: Schema.optional(Schema.Literal(true)),
  botConversationArchiveSupported: Schema.optional(Schema.Literal(true)),
  quotaResumeSupported: Schema.optional(Schema.Literal(true)),
  botContextResetSupported: Schema.optional(Schema.Literal(true)),
  /** `Task.threadActions`, the `thread_prepare` agent tool and `/api/thread-actions/*`. */
  threadActionsSupported: Schema.optional(Schema.Literal(true)),
  /** Same-thread prompt buttons and reviewed command/MCP buttons. */
  responseActionsSupported: Schema.optional(Schema.Literal(true)),
  /** Queued model/reasoning choices become thread defaults when their turn starts. */
  persistentTurnModelsSupported: Schema.optional(Schema.Boolean),
  projectTransfersSupported: Schema.optional(Schema.Boolean),
  /** Review what blocks a thread move, list what stays behind, and schedule the move. */
  scheduledThreadMovesSupported: Schema.optional(Schema.Literal(true)),
  threadHandoffsSupported: Schema.optional(Schema.Boolean),
  /** `/api/tasks/continue-harness` can hold queued messages as paused drafts. */
  harnessSwitchKeepsQueueSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/tasks/fork-message` forks settled history into a new thread. */
  messageForkSupported: Schema.optional(Schema.Literal(true)),
  /** Stores project pin/archive categories and the local-only repository flags. */
  projectOrganizationSupported: Schema.optional(Schema.Literal(true)),
  organizationSettingsSupported: Schema.optional(Schema.Literal(true)),
  sharedOrganizationsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/state/exchange` resolves identities of versions which it already holds. */
  stateReferencesSupported: Schema.optional(Schema.Literal(true)),
  sharedPinnedTabsSupported: Schema.optional(Schema.Literal(true)),
  sharedBrowserProfilesSupported: Schema.optional(Schema.Literal(true)),
  /** Replicated custom overview sections across Threads, Unified, Browser, and Pull Requests + `overview_sections` agent tool. */
  sharedOverviewSectionsSupported: Schema.optional(Schema.Literal(true)),
  /** Terminal BROWSER shim intercepts URL opens and routes them to the thread browser workspace. */
  terminalBrowserOpenSupported: Schema.optional(Schema.Literal(true)),
  /** Push registration accepts per-device `notifyMode` (`'all' | 'needs-you'`). */
  pushFilterSupported: Schema.optional(Schema.Literal(true)),
  /** Proactive background refresh of MCP OAuth tokens before expiry. */
  mcpOAuthBackgroundRefreshSupported: Schema.optional(Schema.Literal(true)),
  /** Fork-based Claude background compaction and native Codex/OpenCode background compaction. */
  backgroundCompactionSupported: Schema.optional(Schema.Literal(true)),
  /** Agent-made interactive Home Screen widgets (buttons, checklists, counters). */
  agentWidgetsSupported: Schema.optional(Schema.Literal(true)),
  /** One-call merge for agent-made PR stacks. */
  prStackMergeSupported: Schema.optional(Schema.Literal(true)),
  /** Promote any subthread (sideThread, delegation, spawnParent, groupedParent) to a top-level thread. */
  subthreadPromotionSupported: Schema.optional(Schema.Literal(true)),
  /** Multi-model SOTA local speech-to-text catalog (Cohere Transcribe 2.0, Nano, Nemotron Unified, Whisper v3 Turbo). */
  dictationModelSelectionSupported: Schema.optional(Schema.Literal(true)),
  /** Bundled Telegram TinyASR local speech-to-text engine (`modelId: 'tinyasr'`). */
  tinyAsrSupported: Schema.optional(Schema.Literal(true)),
  /** Bundled Cua Driver binary and Desktop daemon-backed MCP host. */
  bundledCuaSupported: Schema.optional(Schema.Literal(true)),
  /** Runtime-compiled sandboxed MDX artifacts (`format: "mdx"`). */
  mdxArtifactsSupported: Schema.optional(Schema.Literal(true)),
  /** Quote-anchored inline comment threads on artifacts with 2-rung re-anchoring across revisions. */
  artifactCommentsSupported: Schema.optional(Schema.Literal(true)),
  /** Thread-scoped live MDX signals, `<Slot>` updates, MCP event bindings, and approval-gated `<SignalAction>` dispatch. */
  mdxSignalsSupported: Schema.optional(Schema.Literal(true)),
  /** Transcribe audio from paired devices even when the thread belongs to another computer. */
  crossRuntimeDictationSupported: Schema.optional(Schema.Literal(true)),
  /** Unified agent operation policies, effective capability discovery, and action-level search. */
  agentOperationCapabilitiesSupported: Schema.optional(Schema.Literal(true)),
  /** Approval-gated structured Git commit/push/staging mutations. */
  agentGitMutationsSupported: Schema.optional(Schema.Literal(true)),
  /** Approval-gated PR create/update/comment/artifact/revision-compare mutations. */
  agentForgeMutationsSupported: Schema.optional(Schema.Literal(true)),
  /** Full code review lifecycle (start, draft findings, prepare/publish) via MCP. */
  agentReviewMutationsSupported: Schema.optional(Schema.Literal(true)),
  /** Durable operation handles, receipts, and reconciliation states across reconnects. */
  agentOperationsSupported: Schema.optional(Schema.Literal(true)),
  /** Thread queue, schedule, steer, fork, side-thread, and handoff control via studio_threads. */
  agentThreadControlSupported: Schema.optional(Schema.Literal(true)),
  /** Content-addressed workspace bundles and cross-machine verification. */
  agentWorkspaceBundlesSupported: Schema.optional(Schema.Literal(true)),
  /** Peer-to-peer workspace bundle ingest endpoint for cross-machine transfer. */
  workspaceBundlePeerTransferSupported: Schema.optional(Schema.Literal(true)),
  /** Reproducible verification experiments, bisect, and claim checks on verify_run. */
  agentExperimentsSupported: Schema.optional(Schema.Literal(true)),
  /** Repeatable browser/device/Studio UI verification flows and PR visual evidence. */
  agentUiFlowsSupported: Schema.optional(Schema.Literal(true)),
  /** Multi-condition durable event watches across CI, PRs, threads, operations, and devices. */
  agentEventConditionsSupported: Schema.optional(Schema.Literal(true)),
  /** Scoped Bot Room participation, versioned shared state, and Bot-to-Bot asks. */
  agentRoomParticipationSupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in human-granted desktop computer use held under the desktop lock. */
  agentDesktopCuaSupported: Schema.optional(Schema.Literal(true)),
  /** Opt-in signed install/remove of the Cua Perception visual-grounding extension. */
  cuaPerceptionSupported: Schema.optional(Schema.Literal(true)),
  /** Shared runtime Computer Use broker and lock-aware readiness reporting. */
  cuaLockAwarenessSupported: Schema.optional(Schema.Literal(true)),
  /** Scoped display-sleep prevention while active Computer Use operations run. */
  cuaDisplaySleepGuardSupported: Schema.optional(Schema.Literal(true)),
  /** Thread-level waiting and human remote-unlock handoff for locked desktops. */
  cuaUnlockRecoverySupported: Schema.optional(Schema.Literal(true)),
  /** Linux opt-in isolated private Xvfb desktop for running Cua while the physical screen is locked. */
  cuaPrivateDesktopSupported: Schema.optional(Schema.Literal(true)),
  /** Per-session virtual desktops (Linux private Xvfb displays; macOS Spaces/virtual display guards). */
  sessionDesktopsSupported: Schema.optional(Schema.Literal(true)),
  /** Host virtual desktop capabilities and isolation status for per-session desktops. */
  sessionDesktopCapabilities: Schema.optional(sessionDesktopCapabilitiesSchema),
  /** Active or recently allocated per-session virtual desktops keyed by thread taskId. */
  sessionDesktops: Schema.optional(mutableArray(sessionDesktopInfoSchema)),
  /** macOS opt-in device-signed unattended locked computer use with privacy overlay and HID re-lock. */
  cuaLockedUseSupported: Schema.optional(Schema.Literal(true)),
  /** Install/uninstall and device-key enrollment endpoints for locked computer use. */
  cuaLockedUseSetupSupported: Schema.optional(Schema.Literal(true)),
  /** Transient task-scoped computer-use waiting/approval statuses on this runtime. */
  computerUseTasks: Schema.optional(mutableArray(computerUseTaskStatusSchema)),
  /** Active single-use device-signed unlock challenges awaiting paired-device signature. */
  lockedUseChallenges: Schema.optional(mutableArray(lockedUseChallengeSchema)),
  /** Cross-machine unlock endpoints, on-demand challenge trigger, and live desktop lock summary. */
  crossMachineUnlockSupported: Schema.optional(Schema.Literal(true)),
  /** Cached desktop lock & unlock readiness summary so paired machines can unlock remotely. */
  desktopLockSummary: Schema.optional(desktopLockSummarySchema),
  /** Zero-SSH direct paired-runtime Device Host transport with HTTP artifact upload and WS port forwarding. */
  directDeviceHostsSupported: Schema.optional(Schema.Literal(true)),
  /** Import candidate SSH device hosts from the local ~/.ssh/config file. */
  sshConfigImportSupported: Schema.optional(Schema.Literal(true)),
  /** Inline Linear issue creation from paired Studio clients. */
  linearIssueCreateSupported: Schema.optional(Schema.Literal(true)),
  /** Expanded Device Hub v2 controls (all-platform orientation/appearance, logs, clipboard, location, permissions, wake). */
  deviceHubControlsV2Supported: Schema.optional(Schema.Literal(true)),
  /** Review-card proposals for MCP servers, Bots, redacted problem reports, and guest shares. */
  agentPrepareProposalsSupported: Schema.optional(Schema.Literal(true)),
  /** Project-scoped Briefs for durable decisions, living specs, work items, and prototypes. */
  briefsSupported: Schema.optional(Schema.Literal(true)),
  browserNativeFeaturesSupported: Schema.optional(Schema.Literal(true)),
  /** Composer inline pasted API key/secret review and private file storage. */
  pastedSecretsSupported: Schema.optional(Schema.Literal(true)),
  /** Abort in-progress Git push / commit-and-push operations cleanly. */
  gitPushCancelSupported: Schema.optional(Schema.Literal(true)),
  /** Separate User & Agent thread panes with settled-only User projection and cached mid-turn prefix fork. */
  userAgentThreadsSupported: Schema.optional(Schema.Literal(true)),
  /** Automatic routing of Main Thread requests into a linked Agent subthread in the thread hierarchy. */
  agentSubthreadHierarchySupported: Schema.optional(Schema.Literal(true)),
  /** Whether automatic Main Thread -> Agent subthread routing is enabled on this runtime. */
  agentSubthreadRoutingEnabled: Schema.optional(Schema.Boolean),
  /** Explicit mid-run Main Thread message intent (`coordinate` | `steer` | `queue`) independent of queue pause preservation. */
  mainThreadIntentSupported: Schema.optional(Schema.Literal(true)),
  /** Auto-detect and configure Mac signed iPhone deployment in Device previews settings. */
  iosDeployConfigSupported: Schema.optional(Schema.Literal(true)),
  /** Engine-side bounded console delta ring (`Dovo.consoleDelta`) on desktop browser tabs. */
  desktopBrowserConsoleDeltaSupported: Schema.optional(Schema.Literal(true)),
  /** Authoritative main-process focused-frame origin fencing (`Dovo.focusedFrameOrigin`). */
  desktopBrowserFocusOriginSupported: Schema.optional(Schema.Literal(true)),
  /** Unified zero-knowledge browser sync v2 (HKDF/HLC/AAD/folder adapter); falls back to passphrase transfer on older runtimes. */
  browserSyncV2Supported: Schema.optional(Schema.Literal(true)),
  /** Local hybrid FTS5+vector knowledge brain, episodic lessons, and federated memory sync (#242-#244, #297). */
  knowledgeBrainSupported: Schema.optional(Schema.Literal(true)),
  /** Per-sandbox/Bot Unix-socket allowlist egress proxy with boundary credential injection (#249). */
  egressProxySupported: Schema.optional(Schema.Literal(true)),
  /** Time-bounded composable capability leases with risk-scored auto-approval (#250). */
  capabilityLeasesSupported: Schema.optional(Schema.Literal(true)),
  /** Unified fleet Needs You Decision Deck, loop breaker, and Morning Executive Brief (#260, #262). */
  decisionDeckSupported: Schema.optional(Schema.Literal(true)),
  /** Durable OperationJournal with content-bound decision digests and crash-to-unknown reconciliation. */
  operationDecisionsSupported: Schema.optional(Schema.Literal(true)),
  /** Event-driven DurableWait conditions and deadlines replacing polling loops. */
  durableWaitsSupported: Schema.optional(Schema.Literal(true)),
  /** Durable ContextLedger epochs, pinned Brief rulings, and acceptance-committed delivery receipts. */
  contextDeliverySupported: Schema.optional(Schema.Literal(true)),
  /** Unified ScopedCredentialResolver with probe redaction and stdio env allow-list auditing. */
  scopedCredentialCheckSupported: Schema.optional(Schema.Literal(true)),
  /** Multi-repo pre+post-verified checkpoint manifests and background checkout writer ownership. */
  checkpointManifestSupported: Schema.optional(Schema.Literal(true)),
  /** Durable row-indexed SourceInbox external delivery lifecycle and provenance tracking. */
  externalDeliveryStatusSupported: Schema.optional(Schema.Literal(true)),
  /** Unified durable SurfaceControl controller leases with generation and observation freshness enforcement. */
  surfaceLeaseSupported: Schema.optional(Schema.Literal(true)),
  /** Owner-bound cross-peer operation receipts in PeerDirectory. */
  peerOperationReceiptsSupported: Schema.optional(Schema.Literal(true)),
  /** Manifest-bound resumable byte-range project transfers. */
  projectTransferResumeSupported: Schema.optional(Schema.Literal(true)),
  /** Reversible filtered container sandbox network routed through an active egress forwarder. */
  filteredSandboxNetworkSupported: Schema.optional(Schema.Literal(true)),
  /** Per-PTY monotonic byte cursor ring buffers with subscriber-isolated stream backpressure. */
  terminalOutputCursorSupported: Schema.optional(Schema.Literal(true)),
  /** One-click redacted full-stack Bug Capsules, multi-viewport visual gate, and Meta-Studio trigger (#267, #268, #293). */
  bugCapsuleSupported: Schema.optional(Schema.Literal(true)),
  /** Offline-verifiable Ed25519 Proof-Carrying Code ledger in refs/notes/dovo-proof (#252, #296). */
  signedProofLedgerSupported: Schema.optional(Schema.Literal(true)),
  /** Sandboxed Studio Extensions v2 placements (status-bar, diff-lens, decision-card) and event hooks (#272). */
  extensionsV2Supported: Schema.optional(Schema.Literal(true)),
  /** Local-first versioned Sovereign Apps with SQLite migrations, pinning, and 1-click rollback (#299). */
  sovereignAppsSupported: Schema.optional(Schema.Literal(true)),
  /** Constitutional Mission Programs with signed charters, KPIs, and daily budget gates (#300). */
  missionProgramsSupported: Schema.optional(Schema.Literal(true)),
  /** Hard-isolated multi-client workspace vaults for memory, profiles, and credentials. */
  clientVaultsSupported: Schema.optional(Schema.Literal(true)),
  /** Frontier engineering workflows (intent diff, stacked PRs, file locks, compute mesh, skill compiler, architecture twin, eval arena, pair rooms). */
  frontierWorkflowsSupported: Schema.optional(Schema.Literal(true)),
  /** Zero-IP structural tactic capsules, behavioral forks, and scoped blind proving verdicts. */
  tacticCommonsSupported: Schema.optional(Schema.Literal(true)),
  /** Variational automation dry runs, distinguishing witness synthesis, deny/ask beliefs, and dark code reports. */
  counterfactualSovereigntySupported: Schema.optional(Schema.Literal(true)),
  /** Closed-box protocol compiler with safe read-only probe leases and SQLite DDL generation. */
  protocolCompilerSupported: Schema.optional(Schema.Literal(true)),
  /** Signed QuickJS-WASM protocol kernels, per-field HKDF capability lattices, bidirectional lenses, and blinded oracle gates. */
  meshwareProtocolSupported: Schema.optional(Schema.Literal(true)),
  /** Live browser capture to Meshware kernels, scoped cross-party grants, and Ed25519 tactic bundles. */
  proofCarryingProtocolsSupported: Schema.optional(Schema.Literal(true)),
  /** Interactive Sovereign App A2UI runner, sandboxed SQLite query endpoint, and per-vault filesystem isolation. */
  sovereignAppRunnerSupported: Schema.optional(Schema.Literal(true)),
  /** Active safe-leased protocol probing and background Meshware/Tactic Commons peer sync. */
  peerSyncSupported: Schema.optional(Schema.Literal(true)),
  /** Cross-project Knowledge Brain search endpoint (`GET /api/knowledge-brain/search`) for Launcher and Quick Open. */
  knowledgeBrainGlobalSearchSupported: Schema.optional(Schema.Literal(true)),
  proofIdentityResolutionSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/scm/git-blame` and `/api/scm/git-graph` accept `taskId` and `checkoutId` to read thread worktrees. */
  worktreeGitInsightsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/scm/pulls/review-batch` submits multiple inline PR review comments atomically. */
  batchedPullReviewSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/scm/work/pipelines/failed-logs` streams failed CI job step logs inline. */
  pipelineJobLogsSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/mcp-gateway/probe` and `/api/mcp-gateway/reconnect` inspect and recycle MCP servers live. */
  mcpHealthProbeSupported: Schema.optional(Schema.Literal(true)),
  /** `/api/runtime/lan-discover` discovers local LAN runtimes via mDNS/Bonjour (HTTP + pairing codes preserved). */
  lanDiscoverySupported: Schema.optional(Schema.Literal(true)),
  /** `/api/tasks/commit` accepts `amend: true` for unpushed HEAD commits. */
  commitAmendSupported: Schema.optional(Schema.Literal(true)),
  /** Projects and PR URLs can explicitly bind to the built-in default GitHub CLI connection. */
  defaultGithubCliBindingSupported: Schema.optional(Schema.Literal(true)),
  /** Pinned Sovereign Apps exposed directly in the Desktop rail, Launcher, and Mobile More/Quick Open. */
  pinnedSovereignApps: Schema.optional(mutableArray(pinnedSovereignAppLinkSchema)),
  /** Count of unresolved items currently waiting in this computer's Decision Deck. */
  pendingDecisionCount: Schema.optional(Schema.Number),
  /** Count of active, non-revoked Capability Leases on this computer. */
  activeCapabilityLeaseCount: Schema.optional(Schema.Number),
  agentWidgets: Schema.optional(mutableArray(agentWidgetSchema)),
  mdxSignals: Schema.optional(mutableArray(mdxSignalEntrySchema)),
  terminalBrowserOpens: Schema.optional(mutableArray(terminalBrowserOpenEventSchema)),
  projectWorktreeTransfersSupported: Schema.optional(Schema.Boolean),
  projectTransfers: Schema.optional(mutableArray(projectTransferSchema)),
  scheduledThreadMoves: Schema.optional(mutableArray(scheduledThreadMoveSchema)),
  taskBehaviorSupported: Schema.optional(Schema.Boolean),
  /** Present on scoped replicas; only these threads contain authoritative history. */
  detailTaskIds: Schema.optional(mutableArray(Schema.String)),
  runtimeInstanceId: Schema.optional(Schema.String),
  runtimeId: Schema.optional(Schema.String),
  /** Opaque launch/config revisions, scoped by provider or `acp:${installationId}`. */
  catalogGenerations: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  runtimeAddresses: Schema.optional(mutableArray(Schema.String)),
  /** The runtime process ended unexpectedly before this start; shown until dismissed. */
  lastCrash: Schema.optional(mutableStruct({ at: Schema.String, message: Schema.String })),
  protocolVersion: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  runtimeHost: Schema.optional(Schema.String),
  /** Absent on older hosts. Never infer build support from a profile name. */
  buildEnvironment: Schema.optional(
    mutableStruct({
      platform: Schema.Literals(['macos', 'linux', 'windows', 'unknown']),
      xcodebuild: Schema.Boolean,
    }),
  ),
  runtimeIcon: Schema.optional(runtimeIconSchema),
  sshAddress: Schema.optional(sshAddressSchema),
  releaseVersion: Schema.optional(Schema.String),
  releaseDistribution: Schema.optional(Schema.Literals(['desktop', 'archive', 'source'])),
  releaseCanUpdate: Schema.optional(Schema.Boolean),
  desktopApp: Schema.optional(
    mutableStruct({
      version: Schema.String,
      canUpdate: Schema.Boolean,
      channel: Schema.optional(Schema.Literals(['stable', 'nightly'])),
    }),
  ),
  defaults: Schema.optional(runtimeDefaultsSchema),
  acpInstallations: mutableArray(acpInstallationSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  revision: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  workspace: workspaceSchema,
  approvals: mutableArray(approvalSchema),
  secureInputs: Schema.optional(mutableArray(pendingSecureInputSchema)),
  questions: mutableArray(pendingQuestionSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  terminals: mutableArray(terminalSchema),
  runs: mutableArray(jobRunSchema),
  devices: mutableArray(deviceSchema),
  pendingPeerUpgrades: Schema.optional(mutableArray(peerUpgradeSchema)),
  pendingDevices: mutableArray(
    mutableStruct({
      id: Schema.String,
      name: Schema.String,
      expiresAt: Schema.String,
    }),
  ),
  owner: Schema.Boolean,
})
export const accountInternetConnectionSchema = mutableStruct({
  address: Schema.String,
  token: minValue(Schema.String, 20),
  peer: peerConfigSchema,
  runtimeId: Schema.String,
  session: Schema.String,
})
export const connectionSchema = mutableStruct({
  internet: Schema.optional(accountInternetConnectionSchema),
  accountSession: Schema.optional(Schema.String),
  peer: Schema.optional(peerConfigSchema),
  address: refine(
    urlSchema({
      protocol: /^https?$/,
    }),
    (value) => {
      try {
        const url = new URL(value)
        return !url.username && !url.password
      } catch {
        return false
      }
    },
    'Runtime address must not contain credentials',
  ),
  token: minValue(Schema.String, 20),
  runtimeId: Schema.optional(Schema.String),
  alternateAddresses: Schema.optional(mutableArray(Schema.String)),
  /** Opt-in for a QR-paired computer: use its advertised LAN/VPN addresses when reachable. */
  localNetwork: Schema.optional(Schema.Literal(true)),
})
export const patchSchema = mutableStruct({
  collection: Schema.Literals(['agents', 'repositories', 'tasks', 'automations']),
  id: Schema.String,
  changes: Schema.Record(
    Schema.String,
    Schema.mutableKey(
      mutableStruct({
        before: Schema.Unknown,
        after: Schema.Unknown,
      }),
    ),
  ),
  create: Schema.optional(Schema.Unknown),
})
export const terminalScreenRequestSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  lines: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 300 }))),
})
export const terminalScreenSchema = mutableStruct({
  id: Schema.String,
  cols: Schema.Int,
  rows: Schema.Int,
  buffer: Schema.Literals(['normal', 'alternate']),
  cursor: mutableStruct({ row: Schema.Int, column: Schema.Int }),
  text: Schema.String,
  truncated: Schema.Boolean,
})
export type TerminalScreen = Schema.Schema.Type<typeof terminalScreenSchema>
export const terminalInputSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('ack'),
    bytes: maxValue(
      minValue(Schema.Number.pipe(Schema.check(Schema.isInt())), 1),
      Number.MAX_SAFE_INTEGER,
    ),
  }),
  mutableStruct({
    type: Schema.Literal('ping'),
    nonce: maxValue(minValue(Schema.String, 1), 64),
  }),
  mutableStruct({
    type: Schema.Literal('input'),
    data: maxValue(Schema.String, 65536),
    paste: Schema.optional(Schema.Literals(['start', 'continue', 'end'])),
  }),
  mutableStruct({
    type: Schema.Literal('resize'),
    cols: maxValue(
      minValue(
        Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
          Schema.check(Schema.isInt()),
          Schema.check(
            Schema.isBetween({
              minimum: Number.MIN_SAFE_INTEGER,
              maximum: Number.MAX_SAFE_INTEGER,
            }),
          ),
        ),
        2,
      ),
      500,
    ),
    rows: maxValue(
      minValue(
        Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
          Schema.check(Schema.isInt()),
          Schema.check(
            Schema.isBetween({
              minimum: Number.MIN_SAFE_INTEGER,
              maximum: Number.MAX_SAFE_INTEGER,
            }),
          ),
        ),
        1,
      ),
      300,
    ),
  }),
])
export type RuntimeConnection = Schema.Schema.Type<typeof connectionSchema>
export const workspacePatchResultSchema = mutableStruct({
  revision: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  runtimeInstanceId: Schema.optional(Schema.String),
  reconciled: Schema.optional(Schema.Boolean),
  outcome: Schema.optional(Schema.Literals(['applied', 'reconciled', 'rejected', 'acknowledged'])),
  reason: Schema.optional(Schema.String),
  recoveryId: Schema.optional(Schema.String),
})
export const workspaceRecoverySchema = mutableStruct({
  id: Schema.String,
  createdAt: Schema.String,
  patch: patchSchema,
  host: Schema.Unknown,
  reason: Schema.optional(Schema.String),
})
export const workspaceRecoveriesSchema = mutableStruct({
  edits: mutableArray(workspaceRecoverySchema),
  warnings: Schema.optional(mutableArray(Schema.String)),
  nextCursor: Schema.optional(Schema.String),
})
export type WorkspaceRecovery = Schema.Schema.Type<typeof workspaceRecoverySchema>
export type WorkspacePatchResult = Schema.Schema.Type<typeof workspacePatchResultSchema>
export type RuntimeSnapshot = Schema.Schema.Type<typeof snapshotSchema>
export type WorkspacePatch = Schema.Schema.Type<typeof patchSchema>
export type Approval = Schema.Schema.Type<typeof approvalSchema>
/** Remaining milliseconds before an approval expires, or undefined when the runtime omits `expiresAt`. */
export function approvalRemainingMs(
  approval: Pick<Approval, 'expiresAt'>,
  nowMs = Date.now(),
): number | undefined {
  if (!approval.expiresAt) return undefined
  const deadline = Date.parse(approval.expiresAt)
  if (!Number.isFinite(deadline)) return undefined
  return Math.max(0, deadline - nowMs)
}

/** Concise human countdown for an approval deadline (returns undefined on older runtimes). */
export function formatApprovalCountdown(
  approval: Pick<Approval, 'expiresAt'>,
  nowMs = Date.now(),
): { label: string; urgent: boolean; expired: boolean } | undefined {
  const remaining = approvalRemainingMs(approval, nowMs)
  if (remaining === undefined) return undefined
  if (remaining <= 0) return { label: 'Expired', urgent: true, expired: true }
  const totalSeconds = Math.ceil(remaining / 1000)
  if (totalSeconds < 60) {
    return { label: `Expires in ${totalSeconds}s`, urgent: true, expired: false }
  }
  const minutes = Math.ceil(totalSeconds / 60)
  return {
    label: `Expires in ${minutes}m`,
    urgent: totalSeconds <= 120,
    expired: false,
  }
}

export type RuntimeCapabilityEntry = {
  readonly flag: keyof RuntimeSnapshot
  readonly label: string
  readonly category: 'threads' | 'review' | 'browser' | 'devices' | 'sync' | 'automation'
}

/** Curated map of user-facing runtime capability flags for unified "missing features" reporting. */
export const RUNTIME_CAPABILITY_CATALOG: readonly RuntimeCapabilityEntry[] = [
  { flag: 'threadStartSupported', label: 'Atomic thread start', category: 'threads' },
  { flag: 'draftTextSyncSupported', label: 'Cross-device draft sync', category: 'sync' },
  { flag: 'encryptedClipboardSupported', label: 'Encrypted clipboard sharing', category: 'sync' },
  {
    flag: 'studioBrowserStreamSupported',
    label: 'Remote desktop browser tab streaming',
    category: 'browser',
  },
  {
    flag: 'terminalScrollbackExportSupported',
    label: 'Terminal scrollback search & export',
    category: 'threads',
  },
  { flag: 'quickAiSupported', label: 'Quick AI', category: 'threads' },
  { flag: 'runtimeDictationSupported', label: 'Runtime dictation', category: 'threads' },
  {
    flag: 'crossRuntimeDictationSupported',
    label: 'Cross-computer dictation',
    category: 'threads',
  },
  {
    flag: 'serverFileUploadsSupported',
    label: 'Large file uploads to server path',
    category: 'threads',
  },
  {
    flag: 'modelRaceWorktreeCleanupSupported',
    label: 'Race Mode worktree cleanup',
    category: 'review',
  },
  {
    flag: 'batchedPullReviewSupported',
    label: 'Batched PR review submission',
    category: 'review',
  },
  {
    flag: 'pipelineJobLogsSupported',
    label: 'Inline failed CI job logs',
    category: 'review',
  },
  {
    flag: 'mcpHealthProbeSupported',
    label: 'Live MCP server health & reconnect',
    category: 'devices',
  },
  {
    flag: 'lanDiscoverySupported',
    label: 'Local LAN runtime discovery (mDNS)',
    category: 'sync',
  },
  {
    flag: 'commitAmendSupported',
    label: 'Safe local commit amend',
    category: 'review',
  },
  {
    flag: 'captainsSupported',
    label: 'Director thread coordination',
    category: 'threads',
  },
  {
    flag: 'captainAttachSupported',
    label: 'Director Watching and headless peer grants',
    category: 'threads',
  },
  {
    flag: 'directorV2Supported',
    label: 'Director instructions, goals, status and notes',
    category: 'threads',
  },
  {
    flag: 'directorTakeoverSupported',
    label: 'Director worker claims and transfers',
    category: 'threads',
  },
]

export type MissingCapabilitySummary = {
  readonly missing: readonly RuntimeCapabilityEntry[]
  readonly count: number
  readonly headline: string
}

/** Pure summary of user-facing capabilities missing from an older runtime snapshot. */
export function missingCapabilities(
  snapshot: RuntimeSnapshot | null | undefined,
): readonly RuntimeCapabilityEntry[] {
  if (!snapshot) return []
  return RUNTIME_CAPABILITY_CATALOG.filter((entry) => snapshot[entry.flag] !== true)
}

export function summarizeMissingCapabilities(
  snapshot: RuntimeSnapshot | null | undefined,
  computerName?: string,
): MissingCapabilitySummary {
  const missing = missingCapabilities(snapshot)
  const count = missing.length
  const target = computerName?.trim() || 'This computer'
  const headline =
    count === 0
      ? `${target} supports all current Studio features.`
      : `${target} is missing ${count} ${count === 1 ? 'feature' : 'features'} available in newer Dovo runtimes.`
  return { missing, count, headline }
}

export function approvalRememberLabel(approval: Pick<Approval, 'title' | 'rememberRule'>) {
  if (approval.rememberRule === 'web') return 'Always allow web in this project'
  if (
    approval.rememberRule === 'command' ||
    (approval.rememberRule === undefined && /command|bash|shell/i.test(approval.title))
  )
    return 'Always allow in this project'
  return undefined
}
/** Actions a client may offer for a pending approval, widest last. */
export function approvalActions(
  approval: Pick<Approval, 'title' | 'rememberRule' | 'scopes'>,
): Array<{ decision: ApprovalDecision; label: string }> {
  const actions: Array<{ decision: ApprovalDecision; label: string }> = []
  // The runtime rejects a decision whose scope the provider did not offer.
  if (approval.scopes?.once !== false) actions.push({ decision: 'approve', label: 'Allow once' })
  if (approval.scopes?.session) actions.push({ decision: 'session', label: 'Allow for session' })
  if (approval.scopes?.always)
    actions.push({ decision: 'always', label: approvalRememberLabel(approval) ?? 'Always allow' })
  else {
    const remember = approvalRememberLabel(approval)
    if (remember) actions.push({ decision: 'always', label: remember })
  }
  actions.push({ decision: 'deny', label: 'Deny' })
  return actions
}
export type TerminalInfo = Schema.Schema.Type<typeof terminalSchema>
export type JobRun = Schema.Schema.Type<typeof jobRunSchema>
export const automationRunNeedsReview = (run?: JobRun) =>
  run?.status === 'waiting' &&
  !run.pause &&
  !run.queuedForAdmission &&
  !run.waitingForStepPool &&
  !run.pipelineWait &&
  !run.retryAt
export type JobRunStep = Schema.Schema.Type<typeof jobRunStepSchema>
export type ProviderStatus = Schema.Schema.Type<typeof providerStatusSchema>
const filesResponseSchema = mutableStruct({ files: taskSchema.fields.files })
const rtfSpan = mutableStruct({
  text: Schema.String,
  bold: Schema.optional(Schema.Literal(true)),
  italic: Schema.optional(Schema.Literal(true)),
  underline: Schema.optional(Schema.Literal(true)),
})
export type RtfSpan = typeof rtfSpan.Type

export const responses = {
  automationSubjectRuns: mutableStruct({ runs: mutableArray(jobRunSchema) }),
  webhookHistory: mutableArray(
    mutableStruct({
      at: Schema.String,
      disposition: Schema.Literals(['accepted', 'duplicate', 'paused']),
      runId: Schema.NullOr(Schema.String),
    }),
  ),
  relaySettings: relaySettingsSchema,
  internetStatus: internetStatusSchema,
  internetSetup: internetSetupSchema,
  peerUpgrade: peerUpgradeSchema,
  peerRelayIdentity: mutableStruct({ publicKey: peerRelayIdentitySchema }),
  repositoryOpenTargets: repositoryOpenTargetsSchema,
  ok: mutableStruct({
    ok: Schema.Boolean,
    pending: Schema.optional(Schema.Boolean),
  }),
  queueAction: mutableStruct({
    ok: Schema.Boolean,
    duplicateMessageId: Schema.optional(Schema.String),
    queueMessageIds: Schema.optional(mutableArray(Schema.String)),
    recovered: Schema.optional(Schema.Boolean),
  }),
  pairCode: mutableStruct({
    peer: Schema.optional(peerConfigSchema),
    addresses: Schema.optional(
      mutableArray(mutableStruct({ name: Schema.String, address: Schema.String })),
    ),
    code: Schema.String,
    expiresAt: Schema.String,
  }),
  pairRequest: mutableStruct({
    protocolVersion: Schema.Literal(PAIRING_PROTOCOL_VERSION),
    id: Schema.String,
    secret: Schema.String,
    expiresAt: Schema.String,
  }),
  pairClaim: mutableStruct({
    status: Schema.Literals(['pending', 'approved', 'denied']),
    token: Schema.optional(Schema.String),
  }),
  ticket: mutableStruct({
    ticket: Schema.String,
  }),
  terminal: terminalSchema,
  terminalPaths: mutableStruct({ text: Schema.String }),
  provider: providerStatusSchema,
  files: filesResponseSchema,
  // Older runtimes ignore includeFiles and still return the full file list.
  changesRefresh: Schema.Union([mutableStruct({ ok: Schema.Literal(true) }), filesResponseSchema]),
  localCommits: localCommitsSchema,
  branchDiff: mutableStruct({
    files: taskSchema.fields.files,
    omitted: mutableArray(Schema.String),
    base: Schema.String,
    comparison: Schema.optional(Schema.String),
  }),
  projectDirectory: projectDirectorySchema,
  projectContentSearch: projectContentSearchSchema,
  projectFileList: mutableStruct({
    files: mutableArray(Schema.String),
    truncated: Schema.optional(Schema.Boolean),
  }),
  projectFile: mutableStruct({
    path: Schema.String,
    contents: Schema.String,
    size: Schema.optional(Schema.Number),
    complete: Schema.optional(Schema.Boolean),
    truncated: Schema.optional(Schema.Boolean),
    startLine: Schema.optional(Schema.Number),
    hasMore: Schema.optional(Schema.Boolean),
    cursor: Schema.optional(Schema.String),
    nextCursor: Schema.optional(Schema.String),
    encoding: Schema.optional(Schema.Literal('gb18030')),
    document: Schema.optional(Schema.Array(Schema.Array(rtfSpan))),
  }),
  gitActionState: mutableStruct({
    dirty: Schema.Boolean,
    branch: Schema.String,
    ahead: Schema.Number,
    behind: Schema.Number,
    tracking: Schema.Boolean,
    upstream: Schema.optional(Schema.String),
    upstreamStatus: Schema.optional(Schema.Literals(['gone', 'unknown'])),
    replacements: Schema.optional(mutableArray(Schema.String)),
    canPush: Schema.Boolean,
  }),
  inspected: mutableStruct({
    path: Schema.String,
    branch: Schema.String,
  }),
  commit: mutableStruct({
    commit: Schema.String,
  }),
  pulls: mutableStruct({
    pulls: mutableArray(
      mutableStruct({
        number: Schema.Number.pipe(Schema.check(Schema.isFinite())),
        title: Schema.String,
        url: Schema.String.pipe(Schema.decodeTo(urlSchema())),
        state: Schema.String,
        headRefName: Schema.String,
      }),
    ),
  }),
  job: mutableStruct({
    id: Schema.String,
  }),
  webhook: mutableStruct({
    secret: Schema.String,
    path: Schema.String,
  }),
}

export const runtimePreferencesSchema = mutableStruct({
  sshAddress: sshAddressSchema.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ''))),
  /** Share provider reads with paired computers; server/desktop preference is automatic. */
  enableSharedRetrieval: Schema.optional(Schema.Boolean),
  preferredRetrievalHost: Schema.optional(
    Schema.String.pipe(Schema.check(Schema.isMaxLength(200))),
  ),

  runtimeIcon: runtimeIconSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'desktop' as const)),
  ),
  /** Allow browsing and search in every thread on this computer. Other approvals still apply. */
  allowWebRequests: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  memory: memorySettingsSchema.pipe(
    Schema.withDecodingDefaultType(
      Effect.sync(() => ({
        systemEnabled: false,
        projectlessEnabled: false,
        projectRepositoryIds: [],
      })),
    ),
  ),
  /** Host-local root for new worktrees. Empty uses the launcher's default. */
  worktreesRoot: Schema.String.pipe(
    Schema.check(Schema.isMaxLength(4096)),
    Schema.check(Schema.isPattern(/^[^\0]*$/)),
    Schema.withDecodingDefaultType(Effect.sync(() => '')),
  ),
  /** Prefer Copy-on-Write reflinks (APFS clonefile or Linux Btrfs/XFS FICLONE) when creating new worktrees, falling back to standard Git checkout when unsupported. */
  enableWorktreeCopyOnWrite: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Keep a pre-warmed standby worktree and warm agent worker ready for sub-500ms new threads. */
  enableStandbyWorktrees: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  settledArtifactRetention: artifactRetentionSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'forever' as const)),
  ),
  archivedArtifactRetention: artifactRetentionSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'forever' as const)),
  ),
  enableRemoteDesktop: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  enableArtifacts: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Route incoming top-level Main Thread requests automatically to a linked Agent subthread. */
  enableAgentSubthreadRouting: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  autoProjectModelSelection: taskModelSelectionSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'inherit' as const)),
  ),
  suggestNextPrompt: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Off by default. Holds new unattended work of a thread family after this estimated cost. */
  unattendedSpendLimitUsd: Schema.NullOr(unattendedSpendLimitSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  /** Optional per-project (`repository:<id>`) or per-Bot (`bot:<id>`) spend limit overrides. */
  unattendedSpendLimitOverrides: unattendedSpendLimitOverridesSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => ({}))),
  ),
  /** Exempt explicitly zero-cost / local models (e.g. Ollama, LM Studio, $0 overrides) from blocking spend limits. */
  exemptLocalModelsFromSpendLimit: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Maximum retained local SQLite backup files. */
  backupMaxCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    Schema.withDecodingDefaultType(Effect.sync(() => 5)),
  ),
  /** Maximum total retained bytes across local SQLite backup files. */
  backupMaxBytes: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(
      Schema.isBetween({ minimum: 64 * 1024 * 1024, maximum: 100 * 1024 * 1024 * 1024 }),
    ),
    Schema.withDecodingDefaultType(Effect.sync(() => 512 * 1024 * 1024)),
  ),
  /** Opt-in periodic database cleanup schedule (reversible). */
  scheduledStorageCleanup: mutableStruct({
    enabled: Schema.Boolean,
    intervalDays: Schema.Literals([7, 14, 30]),
    pruneToolPayloadsOlderThanDays: Schema.Literals([30, 60, 90, 180, 365]),
    vacuum: Schema.Boolean,
  }).pipe(
    Schema.withDecodingDefaultType(
      Effect.sync(() => ({
        enabled: false,
        intervalDays: 7 as const,
        pruneToolPayloadsOlderThanDays: 90 as const,
        vacuum: true,
      })),
    ),
  ),
  enableSmartModelSelection: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Experimental: infer primary and linked projects with the title model. */
  enableAutoProjectSelection: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Experimental: enable independent agent reviews, findings and verification. */
  enableCodeReviews: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Experimental: let agents hand PR feedback monitoring to this runtime. */
  enablePullRequestWatching: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  enableGithubEventStreams: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Opt-in: maintain linked editing PRs through CI, review feedback and target updates. */
  enablePullRequestBabysitting: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Experimental: let agents hand pipeline run monitoring to this runtime. */
  enablePipelineWatching: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Let agents discover and stage linked projects for their own thread. */
  enableLinkedProjectsTool: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Advertise only core MCP tools eagerly and discover specialized Studio tools via code mode. */
  compactAgentTools: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => true))),
  /** Allow paired human clients to authorize this runtime's access to their saved computers. */
  enableStudioPeerRegistration: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  enableStudioThreads: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  enableStudioAutomations: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  enableStudioBrowsers: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  enableStudioUI: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  enableStudioDiagnostics: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  browserProfiles: browserProfilesSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(defaultBrowserProfiles)),
  ),
  /** Admission threshold for scheduled worker roots; zero selects a memory-based default. */
  maxConcurrentWorkers: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 128 })),
    Schema.check(Schema.makeFilter((value) => value !== 1)),
    Schema.withDecodingDefaultType(Effect.sync(() => 0)),
  ),
  /** Local bounded CPU summaries after repeated stalls. Off until enabled by the owner. */
  enableFreezeProfiles: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Maximum active child families per parent thread; existing children are never stopped. */
  maxActiveChildAgents: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
    Schema.withDecodingDefaultType(Effect.sync(() => 4)),
  ),
  autoContinueAfterRestart: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Archive tasks with no activity for this many days; 0 turns it off. */
  autoArchiveDays: Schema.Literals([0, 7, 14, 30]).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 0 as const)),
  ),
  /** macOS, Linux and Windows: keep the computer awake while any task is running. */
  preventSleepWhileRunning: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Automatically compact continuing Claude scheduled threads while prompt cache is still warm. */
  enableWarmCacheCompaction: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Serve configured HTTP MCP servers through the credential-isolating local runtime gateway. */
  enableMcpGateway: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Scrub known vault/runtime secret values from agent replies before storing or showing them. */
  enableSecretScrubbing: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Automatically rotate interactive PTY terminals to the next signed-in account on usage limits. */
  enableTerminalAccountFailover: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Unload idle embedded browser tabs automatically when host memory pressure is elevated. */
  enableIdleBrowserUnload: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Scheduled Chief-of-Staff briefing aggregating proactive suggestions and waiting items. */
  botDigest: botDigestConfigSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => defaultBotDigestConfig())),
  ),
  /** Stop thread-owned dev servers and background terminals when settling a thread. */
  autoStopServersOnSettle: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Linux: lower the runtime process OOM score so the kernel targets runaway child builds first. */
  oomProtectRuntime: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => true))),
  /** Clone new repositories into `<root>/<host>/<owner>/<repo>` (`ghq`-style layout). */
  ghqCloneLayout: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Additional local folders scanned for shared Whisper / speech transcription models. */
  speechModelFolders: maxValue(mutableArray(maxValue(Schema.String, 500)), 16).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  /** Optional opt-in cloud dictation provider ('none' keeps dictation 100% local). */
  cloudDictationProvider: Schema.Literals([
    'none',
    'openai-whisper',
    'deepgram',
    'custom-http',
  ]).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'none' as const))),
  /** Personal & repository dictation vocabulary, filler cleanup, and auto hold/tap settings. */
  dictationSettings: dictationSettingsSchema.pipe(
    Schema.withDecodingDefaultType(
      Effect.sync(() => ({
        mode: 'auto' as const,
        stripFillers: true,
        holdThresholdMs: DEFAULT_DICTATION_HOLD_MS,
        vocabulary: [],
      })),
    ),
  ),
  /** User-hosted HTTP/HTTPS quota endpoints polled alongside built-in provider usage. */
  customHttpQuotaSources: maxValue(mutableArray(customHttpQuotaSourceSchema), 16).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  /** Recording Mode privacy toggle and hidden thread tags for screen sharing / streaming. */
  recordingPrivacy: recordingPrivacyConfigSchema.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => defaultRecordingPrivacyConfig())),
  ),
  /** Default "Clean chat" mode hiding intermediate tool-call cards while keeping final answers visible. */
  hideToolCallsDefault: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Deliver subdirectory AGENTS.md/CLAUDE.md lazily via tool results to preserve LLM prompt caches. */
  lazySubdirInstructions: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Pool stateless remote HTTP MCP connections across threads/worktrees (opt-out per server). */
  enableMcpConnectionPooling: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Optional explicit BCP-47 language hint for dictation (empty = automatic detection). */
  dictationLanguage: maxValue(Schema.String, 32).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => '')),
  ),
  /** Disable V8 JIT compilation inside the Code Mode JS sandbox for hardened execution. */
  disableCodeModeV8Jit: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Mute mobile push notifications for a thread while actively focused on desktop/web (reversible). */
  mutePhonePushWhenDesktopFocused: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Apply 300ms cursor glide and dead-frame trimming to agent browser recordings (reversible). */
  browserClipGlideAndTrim: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Track OSC 133 terminal command blocks for prompt jumping and copy/send output (reversible). */
  terminalShellIntegrationBlocks: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Hold scheduled Bot wake-ups while a question or approval card is open on screen (reversible). */
  holdBotWakesDuringOpenQuestions: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Archive a task once its pull request is merged or closed (idle tasks only). */
  archiveOnPullMerge: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Settle (without archiving) idle threads once their main PR is merged or closed. */
  settleOnPullClose: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  /** Verify and attach PRs mentioned in messages or matching the task branch. */
  autoLinkPullRequests: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => true)),
  ),
  /** Housekeeping removes clean worktrees of archived tasks; branches are always kept. */
  removeArchivedWorktrees: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Remove clean Dovo worktrees when their last referencing thread is deleted. */
  removeWorktreesOnThreadDelete: Schema.Boolean.pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => false)),
  ),
  /** Delete activity history older than this many days; 0 keeps that history forever.
   * CLI diagnostics and raw provider events always have a separate seven-day lifetime. */
  activityRetentionDays: Schema.Literals([0, 30, 90, 365]).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 90 as const)),
  ),
  /** Optional mDNS/Bonjour advertisement on the local LAN so nearby devices find this runtime without typing its IP. Pairing codes remain required. */
  enableLanDiscovery: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => true))),
  /** Prefix for new task branches, e.g. `dovo/` or `feature/`; empty for none. */
  branchPrefix: Schema.String.pipe(
    Schema.check(Schema.isMaxLength(40)),
    Schema.check(
      Schema.isPattern(/^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*$/, {
        message: 'Use letters, numbers, dots, dashes or underscores, ending with /',
      }),
    ),
    // Git also rejects `..` and components ending in `.lock` or `.`.
    Schema.check(
      Schema.makeFilter((prefix) => !/\.\.|\.lock\/|\.\//.test(prefix), {
        message: 'Git branch names cannot contain .. or end a part with .lock or .',
      }),
    ),
  ).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'dovo/'))),
})

/** Only transmit the baseline of fields being edited. Unrelated edits remain independent. */
export function preferenceSaveInput(
  changes: Partial<typeof runtimePreferencesSchema.Type>,
  base: typeof runtimePreferencesSchema.Type | null,
  compareSupported?: boolean,
) {
  if (!base || !compareSupported) return changes
  const expectedPreferences = Object.fromEntries(
    Object.keys(changes).map((field) => [field, base[field as keyof typeof base]]),
  )
  return { ...changes, expectedPreferences }
}

/** Tidies a typed branch prefix (`feature` → `feature/`) and reports whether Git accepts it. */
export function normalizeBranchPrefix(input: string) {
  const trimmed = input.trim()
  const prefix = trimmed && !trimmed.endsWith('/') ? `${trimmed}/` : trimmed
  const valid = Schema.decodeUnknownResult(runtimePreferencesSchema)({ branchPrefix: prefix })
  return { prefix, valid: valid._tag === 'Success' }
}

/** Batched PR review submission request (`POST /api/scm/pulls/review-batch`). */
export const pullBatchReviewCommentSchema = mutableStruct({
  path: maxValue(minValue(Schema.String, 1), 4000),
  side: Schema.Literals(['additions', 'deletions']),
  start: Schema.Int.check(Schema.isGreaterThan(0)),
  end: Schema.Int.check(Schema.isGreaterThan(0)),
  body: maxValue(minValue(Schema.String, 1), 65000),
})
export const pullBatchReviewSchema = mutableStruct({
  repositoryId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  connectionId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  headSha: maxValue(minValue(Schema.String, 1), 200),
  baseSha: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  event: Schema.Literals(['COMMENT', 'APPROVE', 'REQUEST_CHANGES']),
  body: maxValue(Schema.String, 65000),
  comments: maxValue(mutableArray(pullBatchReviewCommentSchema), 100),
})
export const pullBatchReviewResponseSchema = mutableStruct({
  url: Schema.optional(Schema.String),
  submittedCount: Schema.Number,
  batched: Schema.Boolean,
})
export type PullBatchReviewComment = Schema.Schema.Type<typeof pullBatchReviewCommentSchema>
export type PullBatchReviewRequest = Schema.Schema.Type<typeof pullBatchReviewSchema>
export type PullBatchReviewResponse = Schema.Schema.Type<typeof pullBatchReviewResponseSchema>

/** Inline failed pipeline job log inspection (`POST /api/scm/work/pipelines/failed-logs`). */
export const pipelineFailedLogsQuerySchema = mutableStruct({
  repositoryId: maxValue(minValue(Schema.String, 1), 200),
  runId: maxValue(minValue(Schema.String, 1), 200),
  jobId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export const pipelineFailedLogsResponseSchema = mutableStruct({
  runId: Schema.String,
  jobId: Schema.optional(Schema.String),
  jobName: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  logs: Schema.String,
  truncated: Schema.optional(Schema.Boolean),
  message: Schema.optional(Schema.String),
})
export type PipelineFailedLogsResponse = Schema.Schema.Type<typeof pipelineFailedLogsResponseSchema>

/** Live MCP server health probe (`POST /api/mcp-gateway/probe`). */
export const mcpServerProbeRequestSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 200),
  transport: Schema.Literals(['http', 'stdio']),
  url: Schema.optional(maxValue(Schema.String, 4096)),
  command: Schema.optional(maxValue(Schema.String, 4096)),
  args: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 1000)), 64)),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})
export const mcpServerProbeToolSchema = mutableStruct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
})
export const mcpServerProbeResultSchema = mutableStruct({
  name: Schema.String,
  ok: Schema.Boolean,
  status: Schema.Literals(['healthy', 'auth-required', 'unreachable', 'error']),
  latencyMs: Schema.Number,
  toolCount: Schema.optional(Schema.Number),
  tools: Schema.optional(mutableArray(mcpServerProbeToolSchema)),
  error: Schema.optional(Schema.String),
  checkedAt: Schema.String,
})
export type McpServerProbeResult = Schema.Schema.Type<typeof mcpServerProbeResultSchema>

/** Local LAN runtime discovered over mDNS/Bonjour (`POST /api/runtime/lan-discover`). */
export const lanDiscoveredRuntimeSchema = mutableStruct({
  runtimeId: Schema.String,
  name: Schema.String,
  address: Schema.String,
  host: Schema.String,
  port: Schema.Number,
  protocolVersion: Schema.optional(Schema.Number),
  lastSeenAt: Schema.String,
})
export const lanDiscoveryResultSchema = mutableStruct({
  enabled: Schema.Boolean,
  runtimes: mutableArray(lanDiscoveredRuntimeSchema),
})
export type LanDiscoveredRuntime = Schema.Schema.Type<typeof lanDiscoveredRuntimeSchema>
export type LanDiscoveryResult = Schema.Schema.Type<typeof lanDiscoveryResultSchema>
