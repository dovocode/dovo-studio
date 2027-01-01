export { CORE_EXTENSION_ID, createCoreExtension } from './extensions/core-extension.js'
export { ExtensionHost } from './extensions/extension-host.js'
export { StateStore } from './state/state.js'
export { sameShallowFields } from './state/shallow-equal.js'
export { sameFlatRecord, sameStringArray, sameSyncValue } from './state/sync-equality.js'
export { isFinishedTurnSteerError } from './effects/steer-fallback.js'
export { appendUniqueRows, clientScopeKey, RequestScope } from './effects/request-scope.js'
export { cliProfileOptions } from './extensions/cli-profile-options.js'
export type {
  ActivationEvent,
  Command,
  CommandHandler,
  Disposable,
  Extension,
  ExtensionContext,
  ExtensionContribution,
  ExtensionInfo,
  ExtensionManifest,
  ExtensionState,
} from './state/types.js'
export { startPolling } from './effects/polling.js'
export { runClientEffect } from './effects/effect-boundary.js'
export { applicationState } from './state/application-state.js'
export { ExtensionError, type ExtensionOperation } from './effects/operation.js'

export { clientTaskScope } from './effects/task-scope.js'
export {
  startReconnecting,
  isPermanentTerminalError,
  type ReconnectingOptions,
  type ReconnectState,
  type ReconnectStatus,
} from './effects/reconnecting.js'
export { startSocketHeartbeat } from './effects/socket-heartbeat.js'
export { terminalInputFrames } from './effects/terminal-input.js'

export { startMcpAppTools } from './effects/mcp-app-tools.js'

export { DiscoveryCache } from './effects/discovery-cache.js'
export {
  ModelCatalogCache,
  type ModelCatalogCacheScope,
  type ModelCatalogCacheStorage,
} from './effects/model-catalog-cache.js'
export {
  imageEditorDocument,
  parseImageEditorResult,
  type ImageEditorResult,
} from './images/image-editor.js'

export { imageEditorFont as offlineEditorFont } from './images/image-editor-script.js'

export {
  ConditionalReadCache,
  type ConditionalReadReply,
} from './effects/conditional-read-cache.js'
export {
  createBotCall,
  botCallSpeech,
  type BotCallAudio,
  type BotCallReply,
  type BotCallState,
} from './effects/bot-call.js'
export {
  startWedgedStreamProbe,
  type StreamProbeOutcome,
  type WedgedStreamProbeOptions,
} from './effects/wedged-stream-probe.js'
export {
  ReadAloudController,
  markdownToSpeechText,
  nextDictationState,
  type DictationTriggerMode,
  type ReadAloudState,
} from './effects/read-aloud.js'
export {
  BotLastChatMemory,
  partitionBotSideChats,
  type BotSideChatEntry,
} from './effects/bot-view-memory.js'
export {
  formatRetryCountdown,
  normalizeSubtaskEndState,
  type RetryCountdownInput,
  type RetryCountdownView,
  type SubtaskEndState,
} from './effects/retry-countdown.js'
export {
  createLiveAnnouncementQueue,
  type AriaLivePoliteness,
  type LiveAnnouncement,
} from './effects/live-announcements.js'
export {
  parseCustomFrontendTarget,
  CustomFrontendOverrideState,
  type CustomFrontendTarget,
} from './effects/custom-frontend-loader.js'
export {
  parseMarkdownTable,
  exportTableAsAlignedText,
  exportTableAsSvg,
  type ParsedTableData,
} from './effects/table-export.js'
export {
  ScrollFreezeListOrder,
  selectNotificationsToAutoClear,
  type PendingThreadNotification,
} from './effects/mobile-scroll-freeze.js'
export {
  probeCrossPathDirectEndpoint,
  VoicePillController,
  DailySpendTracker,
  formatLiveToolElapsed,
  shouldHopComposerTabToTerminal,
  SpeculativePrewarmCoordinator,
  type CrossPathProbeResult,
  type ApiUsageTurnEntry,
} from './effects/round3-4-effects.js'
export {
  StagedUploadCoordinator,
  isThreadOnlyModelOverrideEvent,
  InstantBlankChatController,
  ThreadHistoryNavigator,
  DesktopBulkSelectionState,
  ThemeComparePreviewController,
  CarriedTurnReconnectTracker,
} from './effects/competitive-effects.js'
