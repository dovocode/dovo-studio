import { defineStudioExtension } from '@dovo/studio-core'
export const tasksExtension = defineStudioExtension(
  { id: 'dovo.tasks', name: 'Threads', version: '0.1.0' },
  [
    {
      id: 'studio-extensions',
      title: 'Studio extensions',
      icon: 'agents',
      order: 8,
      navigationGroup: 'settings',
      settingsSection: 'agents',
      settingsScope: 'computer',
      load: () => import('./studio-extensions/view'),
    },
    {
      id: 'studio-extension-page',
      title: 'Extension page',
      icon: 'workspace',
      order: 9,
      navigationGroup: 'hidden',
      load: () => import('./studio-extensions/page'),
    },
    {
      id: 'sovereign-app-runner',
      title: 'Local app',
      icon: 'artifacts',
      order: 9.5,
      navigationGroup: 'hidden',
      load: () => import('./sovereign-apps/sovereign-app-view'),
    },
    {
      id: 'peer-sharing',
      title: 'Peer sharing',
      icon: 'runtime',
      order: 9.6,
      navigationGroup: 'hidden',
      load: () => import('./review/tools/peer-sharing-view'),
    },
    { id: 'tasks', title: 'Threads', icon: 'tasks', order: 0, load: () => import('./view') },
    {
      id: 'dashboards',
      title: 'Dashboards',
      icon: 'dashboards',
      order: 0.35,
      load: () => import('./dashboards/view'),
    },
    {
      id: 'bots',
      title: 'Bots',
      icon: 'agents',
      order: 0.1,
      keywords: 'assistants roles responsibilities memory routines',
      load: () => import('./bots/view'),
    },
    {
      id: 'workspace',
      title: 'Workspace',
      icon: 'workspace',
      order: -0.25,
      load: () => import('./unified/workspace-view'),
    },
    {
      id: 'activity-inbox',
      title: 'Inbox',
      icon: 'inbox',
      order: -0.15,
      keywords: 'inbox attention approvals needs you triage notifications',
      load: () => import('./unified/activity-inbox-view'),
    },
    {
      id: 'decision-deck',
      title: 'Decision deck',
      icon: 'inbox',
      order: -0.14,
      navigationGroup: 'hidden',
      load: () => import('./decision-deck/decision-deck-view'),
    },
    {
      id: 'terminals',
      title: 'Terminals',
      icon: 'terminal',
      order: 0.4,
      load: () => import('./terminal/terminal-workspace'),
    },
    {
      id: 'browser',
      title: 'Browser',
      icon: 'browser',
      order: 0.25,
      load: () => import('./browser/browser-view'),
    },
    {
      id: 'artifacts',
      title: 'Artifacts',
      icon: 'artifacts',
      order: 0.5,
      keywords: 'documents previews html svg code artifacts',
      load: () => import('./artifacts-view'),
    },
    {
      id: 'archived-tasks',
      title: 'Archived threads',
      icon: 'tasks',
      order: 9,
      navigationGroup: 'settings',
      settingsSection: 'tasks',
      keywords: 'archive restore threads history deleted old',
      load: () => import('./list/archived-view'),
    },
  ],
)
export { HostResourcesBadge } from './detail/host-resources-badge'
export { BrowserTakeoverButton, PortForwardToggle } from './browser/browser-takeover-button'
export { ComposerCitationsBar } from './chat/composer/citations-bar'
export { McpGatewayPanel } from './dialogs/mcp-gateway-panel'
export { ActiveSessionGrantsBanner } from './chat/approval-action-card'
export { ContextBreakdownBar } from './detail/context-breakdown-bar'
export { GitGraphView, GitBlameView } from './files/git-graph-view'
export { ThreadPrivacyBar } from './list/thread-privacy-bar'
export { GuestSharePanel } from './dialogs/guest-share-dialog'
export { InlineDiffCard, RetryCountdownBanner, TableExportButtons } from './chat/inline-diff-card'
export {
  WelcomeCliSetupChecklist,
  PdfPasswordPrompt,
  AgentFeedbackApprovalCard,
  type WelcomeCliCheckItem,
} from './dialogs/welcome-cli-setup'
export {
  VerifiedElicitationBadge,
  PromptCancellationBanner,
  PluginConnectCard,
  AccountSwitchShimmerDivider,
  LiveToolElapsedBadge,
  TurnMetadataToolCardsStrip,
  PinnedChatPlanCard,
  UnifiedVoiceDictationPill,
  ForkConversationButton,
  HarnessLockReasonFooter,
} from './chat/round3-4-chat-cards'
export {
  DailyApiSpendChip,
  MultiRepoMarketplacePanel,
  LocalModelDiscoveryPanel,
  DiagnosticsAndPhoneHandoffPanel,
  ProxyAndBridgeSettingsPanel,
  LarkConnectorPanel,
  WebFetchAndSkillLayoutPanel,
} from './dialogs/round3-4-settings-panels'
export { shouldBypassTerminalMouseReporting } from './terminal/shift-selection'
export {
  FloatingMiniComposer,
  EditableApprovalArgsForm,
  SelectiveCompactionBanner,
  HtmlArtifactSearchAndCommentBar,
  WebMcpToolsBadge,
  DynamicWorkflowStepCard,
  SwarmBoardPanel,
  BotAsksLedgerPanel,
  AutomationRunSummaryCard,
} from './chat/competitive-workspace-ui'
export {
  OrchestratorDualModelPanel,
  SupervisedSidecarsPanel,
  HostProfileAndObservabilityPanel,
} from './dialogs/competitive-settings-panels'
export { BriefPane } from './briefs/brief-pane'
export { PromoteToBriefDialog, type PromoteToBriefMode } from './briefs/promote-to-brief-dialog'
