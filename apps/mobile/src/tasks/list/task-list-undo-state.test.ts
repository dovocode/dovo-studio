import { describe, expect, it, vi } from 'vite-plus/test'
import {
  classifyUndoFailure,
  createUndoIntent,
  executeUndoIntent,
  shouldAutoDismissUndoIntent,
} from './task-list-undo-state'

describe('offline task list undo (#47)', () => {
  it('keeps snooze undo bound to its owning computer while offline and restores exactly once after reconnect', async () => {
    const confirmedTokens = new Set<string>()
    let connected = false
    const sendUndo = vi.fn<Parameters<typeof executeUndoIntent>[1]['sendUndo']>(async () => ({
      ok: true as const,
    }))

    const intent = createUndoIntent({
      id: 'undo-1',
      token: 'tok-snooze-1',
      taskId: 'task-42',
      title: 'Fix OAuth redirect',
      action: 'snooze',
      ownerRuntimeId: 'mac-office',
      ownerComputerName: 'Office Mac',
      now: 1_700_000_000_000,
    })

    // Step 1: User taps Undo while phone is offline.
    const offlineAttempt = await executeUndoIntent(intent, {
      confirmedTokens,
      isOwnerConnected: () => connected,
      sendUndo,
    })
    expect(offlineAttempt.restored).toBe(false)
    expect(offlineAttempt.sentCount).toBe(0)
    expect(offlineAttempt.nextIntent?.status).toBe('pending-offline')
    expect(offlineAttempt.nextIntent?.ownerRuntimeId).toBe('mac-office')
    expect(shouldAutoDismissUndoIntent(offlineAttempt.nextIntent)).toBe(false)

    // Step 2: Owning computer reconnects and user retries Undo -> restores once.
    connected = true
    const reconnectAttempt = await executeUndoIntent(offlineAttempt.nextIntent!, {
      confirmedTokens,
      isOwnerConnected: () => connected,
      sendUndo,
    })
    expect(reconnectAttempt.restored).toBe(true)
    expect(reconnectAttempt.nextIntent).toBeNull()
    expect(reconnectAttempt.sentCount).toBe(1)
    expect(sendUndo).toHaveBeenCalledTimes(1)
    expect(sendUndo).toHaveBeenCalledWith('mac-office', 'tok-snooze-1')

    // Duplicate retry of the already confirmed token does not re-send.
    const duplicate = await executeUndoIntent(offlineAttempt.nextIntent!, {
      confirmedTokens,
      isOwnerConnected: () => connected,
      sendUndo,
    })
    expect(duplicate.sentCount).toBe(0)
    expect(sendUndo).toHaveBeenCalledTimes(1)
  })

  it('preserves a newer edit from another device and distinguishes superseded vs expired undo tokens', async () => {
    const intent = createUndoIntent({
      id: 'undo-2',
      token: 'tok-snooze-2',
      taskId: 'task-99',
      title: 'Migrate database',
      action: 'snooze',
      ownerRuntimeId: 'mac-office',
      ownerComputerName: 'Office Mac',
    })

    // Another device changed the thread meanwhile -> 409/superseded keeps newer state.
    const superseded = await executeUndoIntent(intent, {
      isOwnerConnected: () => true,
      sendUndo: async () => ({ ok: false, reason: 'superseded' }),
    })
    expect(superseded.restored).toBe(false)
    expect(superseded.preservedNewerChange).toBe(true)
    expect(superseded.nextIntent?.status).toBe('superseded')
    expect(superseded.nextIntent?.message).toMatch(/newer change/i)

    // Expired undo token explains expiration clearly.
    const expired = classifyUndoFailure(new Error('410 undo token expired'), 'Office Mac')
    expect(expired.kind).toBe('expired')
    expect(expired.message).toMatch(/expired/i)
  })
})
