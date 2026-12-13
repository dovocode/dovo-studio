export type WorkspaceStorageErrorSource =
  | 'registryLoad'
  | 'workspaceLoad'
  | 'registry'
  | 'workspaceSave'
  | 'pairingRecovery'
  | 'outboxBackup'
  | 'detachedMissing'
  | 'cache'
  | 'cacheMigration'
  | 'routes'
  | 'legacyRecovery'

export const WORKSPACE_STORAGE_ERROR_PRIORITY: readonly WorkspaceStorageErrorSource[] = [
  'registryLoad',
  'workspaceLoad',
  'registry',
  'workspaceSave',
  'pairingRecovery',
  'outboxBackup',
  'detachedMissing',
  'cache',
  'cacheMigration',
  'routes',
  'legacyRecovery',
]

export { type StorageErrorMap, updateStorageIssue, activeStorageIssue } from '../storage-issues'
