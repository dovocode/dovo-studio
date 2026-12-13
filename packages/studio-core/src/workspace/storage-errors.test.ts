import { expect, it } from 'vite-plus/test'
import {
  WORKSPACE_STORAGE_ERROR_PRIORITY,
  activeStorageIssue,
  updateStorageIssue,
  type StorageErrorMap,
  type WorkspaceStorageErrorSource,
} from './storage-errors'

it('tracks desktop/web storage errors independently so clearing registry never wipes workspace or cache failures', () => {
  let errors: StorageErrorMap<WorkspaceStorageErrorSource> = {}
  errors = updateStorageIssue(errors, 'workspaceLoad', 'Workspace could not be loaded.')
  errors = updateStorageIssue(errors, 'cache', 'Offline cache write failed.')
  errors = updateStorageIssue(errors, 'registry', 'Could not save runtime connections.')
  expect(activeStorageIssue(errors, WORKSPACE_STORAGE_ERROR_PRIORITY)).toBe(
    'Workspace could not be loaded.',
  )

  // Saving the registry later only clears the registry issue, preserving workspaceLoad and cache.
  errors = updateStorageIssue(errors, 'registry', null)
  expect(errors.registry).toBeUndefined()
  expect(errors.workspaceLoad).toBe('Workspace could not be loaded.')
  expect(errors.cache).toBe('Offline cache write failed.')
  expect(activeStorageIssue(errors, WORKSPACE_STORAGE_ERROR_PRIORITY)).toBe(
    'Workspace could not be loaded.',
  )

  // Clearing higher-priority issues reveals remaining lower-priority storage errors.
  errors = updateStorageIssue(errors, 'workspaceLoad', null)
  expect(activeStorageIssue(errors, WORKSPACE_STORAGE_ERROR_PRIORITY)).toBe(
    'Offline cache write failed.',
  )

  // Cache recovery clears the cache issue and restores clean state.
  errors = updateStorageIssue(errors, 'cache', null)
  expect(activeStorageIssue(errors, WORKSPACE_STORAGE_ERROR_PRIORITY)).toBeNull()
})

it('preserves map identity on no-op updates and clears', () => {
  const initial: StorageErrorMap<WorkspaceStorageErrorSource> = {}
  expect(updateStorageIssue(initial, 'cache', null)).toBe(initial)
  expect(updateStorageIssue(initial, 'cache', '   ')).toBe(initial)
  const failed = updateStorageIssue(initial, 'cache', 'Disk full')
  expect(updateStorageIssue(failed, 'cache', 'Disk full')).toBe(failed)
})
