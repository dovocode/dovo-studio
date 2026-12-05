export { CORE_EXTENSION_ID, createCoreExtension } from './extensions/core-extension.js'
export { ExtensionHost } from './extensions/extension-host.js'
export { StateStore } from './state/state.js'
export { sameShallowFields } from './state/shallow-equal.js'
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
export { startReconnecting } from './effects/reconnecting.js'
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
