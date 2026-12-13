import { expect, it } from 'vite-plus/test'
import {
  MOBILE_STORAGE_ERROR_PRIORITY,
  activeStorageIssue,
  updateStorageIssue,
  type MobileStorageErrorSource,
  type StorageErrorMap,
} from './storage-errors'

it('tracks mobile storage errors independently so registry writes never wipe cache or saved-action failures', () => {
  let errors: StorageErrorMap<MobileStorageErrorSource> = {}
  errors = updateStorageIssue(errors, 'mutations', 'Could not load saved actions. Locked')
  errors = updateStorageIssue(errors, 'cache', 'Could not load the offline cache. Locked')
  errors = updateStorageIssue(errors, 'registry', 'Keychain busy')
  expect(activeStorageIssue(errors, MOBILE_STORAGE_ERROR_PRIORITY)).toBe('Keychain busy')

  // Registry persistence succeeding must not hide pending mutations or offline cache errors.
  errors = updateStorageIssue(errors, 'registry', null)
  expect(activeStorageIssue(errors, MOBILE_STORAGE_ERROR_PRIORITY)).toBe(
    'Could not load saved actions. Locked',
  )

  // Offline recovery clearing mutations reveals the remaining cache error until cache recovers too.
  errors = updateStorageIssue(errors, 'mutations', null)
  expect(activeStorageIssue(errors, MOBILE_STORAGE_ERROR_PRIORITY)).toBe(
    'Could not load the offline cache. Locked',
  )

  errors = updateStorageIssue(errors, 'cache', null)
  expect(activeStorageIssue(errors, MOBILE_STORAGE_ERROR_PRIORITY)).toBeNull()
})

it('preserves map identity on no-op updates and clears', () => {
  const initial: StorageErrorMap<MobileStorageErrorSource> = {}
  expect(updateStorageIssue(initial, 'fleet', null)).toBe(initial)
  const failed = updateStorageIssue(initial, 'fleet', 'Network state error')
  expect(updateStorageIssue(failed, 'fleet', 'Network state error')).toBe(failed)
})
