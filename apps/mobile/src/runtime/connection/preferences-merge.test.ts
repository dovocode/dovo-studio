import { describe, expect, it } from 'vite-plus/test'
import {
  buildPreferencePatch,
  reconcilePreferenceConflict,
  resolvePreferenceConflict,
  retainUnsavedOnFailure,
} from './preferences-merge'

type SamplePrefs = {
  appearance: 'light' | 'dark'
  notifyOnComplete: boolean
  branchPrefix: string
}

const initial: SamplePrefs = {
  appearance: 'light',
  notifyOnComplete: false,
  branchPrefix: 'dovo/',
}

describe('Prevent one settings page from undoing another page’s save (#96)', () => {
  it('merges independent changes across devices without overwriting the other page’s save', () => {
    // Device 1 edits appearance from version 1
    const patchFromDevice1 = buildPreferencePatch(
      initial,
      { appearance: 'dark', notifyOnComplete: false },
      1,
    )
    // Only the changed field is included in the patch
    expect(patchFromDevice1.changedKeys).toEqual(['appearance'])
    expect(patchFromDevice1.changes).toEqual({ appearance: 'dark' })
    expect(patchFromDevice1.expectedVersion).toBe(1)

    // Meanwhile Device 2 already saved notifyOnComplete: true (server is now at version 2)
    const serverV2: SamplePrefs = {
      ...initial,
      notifyOnComplete: true,
    }

    const reconciled = reconcilePreferenceConflict({
      baseCommitted: initial,
      patch: patchFromDevice1,
      serverVersion: 2,
      serverValue: serverV2,
    })

    expect(reconciled.status).toBe('auto-merged')
    if (reconciled.status !== 'auto-merged') throw new Error('Unexpected result')
    expect(reconciled.mergedPreview).toEqual({
      appearance: 'dark',
      notifyOnComplete: true,
      branchPrefix: 'dovo/',
    })
    expect(reconciled.nextPatch.expectedVersion).toBe(2)
    expect(reconciled.nextPatch.changes).toEqual({ appearance: 'dark' })
  })

  it('surfaces a conflict before overwriting when two devices change the same setting concurrently', () => {
    const localPatch = buildPreferencePatch(initial, { branchPrefix: 'feat/' }, 1)
    const serverV2: SamplePrefs = { ...initial, branchPrefix: 'fix/' }

    const reconciled = reconcilePreferenceConflict({
      baseCommitted: initial,
      patch: localPatch,
      serverVersion: 2,
      serverValue: serverV2,
    })

    expect(reconciled.status).toBe('conflict')
    if (reconciled.status !== 'conflict') throw new Error('Unexpected result')
    expect(reconciled.conflict.collisions).toEqual([
      {
        key: 'branchPrefix',
        baseValue: 'dovo/',
        localValue: 'feat/',
        serverValue: 'fix/',
      },
    ])
    expect(reconciled.pendingUnsaved).toEqual({ branchPrefix: 'feat/' })

    const keepLocal = resolvePreferenceConflict(reconciled.conflict, 'keep-local')
    expect(keepLocal.retryPatch?.expectedVersion).toBe(2)
    expect(keepLocal.retryPatch?.changes).toEqual({ branchPrefix: 'feat/' })

    const useServer = resolvePreferenceConflict(reconciled.conflict, 'use-server')
    expect(useServer.retryPatch).toBeNull()
    expect(useServer.nextCommitted.branchPrefix).toBe('fix/')
  })

  it('retains the unsaved value on save failure', () => {
    const failed = retainUnsavedOnFailure<SamplePrefs>(
      {},
      { appearance: 'dark' },
      'Connection dropped',
    )
    expect(failed.status).toBe('failed')
    if (failed.status !== 'failed') throw new Error('Unexpected result')
    expect(failed.pendingUnsaved).toEqual({ appearance: 'dark' })
  })
})
