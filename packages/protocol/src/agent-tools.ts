// Narrow entry for the per-agent MCP tool bridge. Keep it to schema leaves so each bridge process
// avoids loading the full protocol barrel.
export {
  decode,
  mutableArray,
  mutableStruct,
  minValue,
  maxValue,
  uuidSchema,
} from './shared/schema.js'
export { attachmentSchema } from './shared/attachments.js'
export { runtimeRequestTimeout } from './shared/request-timeout.js'
export { memoryScopeSchema } from './runtime/memory.js'
export { previewDevicesSchema, previewResultSchema } from './runtime/previews/previews.js'
export {
  deviceHostInstallSchema,
  deviceDeployCommandSchema,
  deviceHostForwardSchema,
} from './runtime/previews/device-hosts.js'
export { deviceGestureSchema, deviceButtonSchema } from './runtime/previews/device-input.js'
export {
  BROWSER_UPLOAD_MAX_FILES,
  remoteBrowserDownloadSchema,
  remoteBrowserInputSchema,
} from './runtime/previews/remote-browser.js'
export { linkedProjectsCommandSchema } from './runtime/linked-project-tools.js'
export {
  agentQuestionCommandSchema,
  agentTodosCommandSchema,
} from './conversation/workflow/agent-interactions.js'
export {
  noStudioTools,
  studioToolsSchema,
  studioThreadsCommandSchema,
  studioAutomationsCommandSchema,
  studioUICommandSchema,
  studioDiagnosticsCommandSchema,
  type StudioTools,
} from './runtime/studio-tools.js'
export {
  secureInputCommandSchema,
  secureInputResultSchema,
} from './conversation/workflow/secure-input.js'
export {
  threadPrepareCommandSchema,
  responsePrepareCommandSchema,
  automationPrepareCommandSchema,
  automationListCommandSchema,
} from './tasks/thread-actions.js'

export { workflowCommandSchema } from './tasks/workflow-tools.js'

export { botSkillProposalInputSchema, botSkillSourcesInputSchema } from './tasks/bot-skills.js'
export { botWakeupToolInputSchema } from './tasks/bot-wakeups-schema.js'
export { botItemToolInputSchema } from './tasks/bot-item-requests.js'
export { taskCheckpointToolInputSchema } from './tasks/task-checkpoints.js'
export { botSuggestToolInputSchema } from './tasks/bot-look-around.js'
export { botMcpServerInputSchema, botMcpToolInputSchema } from './tasks/bot-mcp-schema.js'
export {
  modelRaceToolInputSchema,
  diffHunksToolInputSchema,
  secondModelReviewToolInputSchema,
  recallContextToolInputSchema,
  checkpointRewindToolInputSchema,
  livePreviewToolInputSchema,
  checkFileCollisionsToolInputSchema,
  analyzeBlastRadiusToolInputSchema,
  dailyDigestToolInputSchema,
  exportSessionBriefToolInputSchema,
  linkedPrPlanToolInputSchema,
  proposeProjectRuleToolInputSchema,
  envDoctorToolInputSchema,
  visualDiffToolInputSchema,
} from './tasks/agent-workflow-tools-schema.js'
export {
  codeIntelToolInputSchema,
  verifyRunToolInputSchema,
  gitContextToolInputSchema,
  terminalQueryToolInputSchema,
  contextControlToolInputSchema,
  forgeWorkToolInputSchema,
  codeReviewToolInputSchema,
  docExtractToolInputSchema,
  devServersToolInputSchema,
  worktreeOpsToolInputSchema,
  usageTelemetryToolInputSchema,
  semanticSearchToolInputSchema,
  guardrailsBenchToolInputSchema,
  workspaceIntelToolInputSchema,
} from './tasks/mcp-efficiency-tools-schema.js'
export { studioLeapfrogToolInputSchema } from './tasks/leapfrog-features.js'
export { botIntelligenceToolInputSchema } from './tasks/bot-intelligence.js'
export { compactBrowserSnapshot } from './tasks/mcp-efficiency-helpers.js'
export { threadWaitBarrierToolInputSchema } from './tasks/thread-barriers.js'
export { threadGroupingToolInputSchema } from './tasks/thread-groups.js'
export { settleThreadToolInputSchema } from './tasks/settle-thread.js'
export { overviewSectionsToolInputSchema } from './runtime/connection/shared-overview-sections.js'
export { agentWidgetsToolInputSchema } from './tasks/agent-widgets.js'
export { mdxSignalsToolInputSchema } from './conversation/presentation/mdx-signals.js'
export { prStackMergeToolInputSchema } from './scm/pr-stack-merge.js'
export {
  operationToolInputSchema,
  workspaceBundleToolInputSchema,
  workspaceBundleReceiveSchema,
  watchToolInputSchema,
  uiFlowToolInputSchema,
  roomToolInputSchema,
  botAskToolInputSchema,
  desktopCuaToolInputSchema,
  prepareProposalToolInputSchema,
} from './tasks/agent-primitives-schema.js'
export { knowledgeBrainToolInputSchema } from './tasks/knowledge-brain.js'
export { capabilityLeaseToolInputSchema } from './tasks/capability-leases.js'
export { egressProxyToolInputSchema } from './runtime/egress-proxy.js'
export { decisionDeckToolInputSchema } from './tasks/decision-deck.js'
export { bugCapsuleToolInputSchema } from './tasks/bug-capsule.js'
export { proofLedgerToolInputSchema } from './tasks/proof-receipt.js'
export { sovereignAppToolInputSchema } from './tasks/sovereign-app.js'
export { missionProgramToolInputSchema } from './tasks/mission-program.js'
export { clientVaultToolInputSchema } from './tasks/client-vaults.js'
export { frontierOpsToolInputSchema } from './tasks/frontier-workflows.js'
export { tacticCommonsToolInputSchema } from './tasks/tactic-commons.js'
export { counterfactualSovereigntyToolInputSchema } from './tasks/counterfactual-sovereignty.js'
export { protocolCompilerToolInputSchema } from './tasks/protocol-compiler.js'
export { meshwareToolInputSchema } from './tasks/meshware.js'
