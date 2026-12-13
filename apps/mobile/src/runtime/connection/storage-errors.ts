export type MobileStorageErrorSource =
  | 'registry'
  | 'mutations'
  | 'signOutCleanup'
  | 'pairingRecovery'
  | 'cache'
  | 'routes'
  | 'fleet'

export const MOBILE_STORAGE_ERROR_PRIORITY: readonly MobileStorageErrorSource[] = [
  'registry',
  'mutations',
  'signOutCleanup',
  'pairingRecovery',
  'cache',
  'routes',
  'fleet',
]

export {
  type StorageErrorMap,
  updateStorageIssue,
  activeStorageIssue,
} from '@dovo/studio-core/storage-issues'
