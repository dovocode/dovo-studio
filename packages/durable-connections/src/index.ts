export {
  compareVersions,
  mergeLatest,
  pendingLatest,
  nextRevision,
  type VersionStamp,
} from './register.js'
export {
  DurableState,
  StateProtocolError,
  StateGapError,
  StateRollbackError,
  StateReferenceError,
  STATE_MAX_BATCH_BYTES,
  STATE_MAX_EXCHANGE_BYTES,
} from './state.js'
export type {
  StateVersion,
  StateVersionRepair,
  StateChange,
  StateReference,
  StateWireBatch,
  StateBatch,
  StateRequest,
  StateResponse,
  StateSnapshot,
  StateStorage,
  DurableStateOptions,
} from './state.js'
export {
  startReconnecting,
  isPermanentTerminalError,
  type ReconnectingOptions,
  type ReconnectState,
  type ReconnectStatus,
} from './reconnecting.js'
export { startReplication, type ReplicationOptions } from './replication.js'
export { jsonStateStorage } from './storage.js'
export { startPolling } from './polling.js'
