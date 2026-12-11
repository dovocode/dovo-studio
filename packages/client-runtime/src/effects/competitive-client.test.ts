import { describe, expect, it } from 'vite-plus/test'
import {
  CarriedTurnReconnectTracker,
  DesktopBulkSelectionState,
  InstantBlankChatController,
  isThreadOnlyModelOverrideEvent,
  StagedUploadCoordinator,
  ThemeComparePreviewController,
  ThreadHistoryNavigator,
} from '../index.js'

describe('competitive client-runtime effects', () => {
  it('#2 send-while-uploading settles automatically once attachments finish', () => {
    const coord = new StagedUploadCoordinator()
    const now = '2026-12-11T17:30:00.000Z'
    coord.upsert({
      id: 'a1',
      clientAttachmentId: 'c1',
      draftId: 'd1',
      name: 'shot.png',
      mimeType: 'image/png',
      sizeBytes: 1000,
      state: 'uploading',
      createdAt: now,
      updatedAt: now,
    })
    const req = coord.requestSendWhileUploading('d1', 'Check this screenshot')
    expect(req.dispatchNow).toBe(false)
    expect(req.pendingIds).toEqual(['c1'])

    coord.upsert({
      id: 'a1',
      clientAttachmentId: 'c1',
      draftId: 'd1',
      name: 'shot.png',
      mimeType: 'image/png',
      sizeBytes: 1000,
      state: 'ready',
      createdAt: now,
      updatedAt: now,
    })
    const ready = coord.consumeReadySend('d1')
    expect(ready?.messageText).toBe('Check this screenshot')
    expect(ready?.attachments).toHaveLength(1)
  })

  it('#11/#13/#16/#18/#19/#54 client helpers behave deterministically', () => {
    expect(isThreadOnlyModelOverrideEvent({ metaKey: true })).toBe(true)
    expect(isThreadOnlyModelOverrideEvent({ metaKey: false, ctrlKey: false })).toBe(false)

    const blank = new InstantBlankChatController('local-1')
    blank.queueFirstMessage('Start refactor')
    expect(blank.bindHostTask('task-99')).toEqual({
      taskId: 'task-99',
      flushMessage: 'Start refactor',
    })

    const nav = new ThreadHistoryNavigator()
    nav.visit('tasks:t1')
    nav.visit('tasks:t2')
    expect(nav.back()).toBe('tasks:t1')
    expect(nav.forward()).toBe('tasks:t2')

    const bulk = new DesktopBulkSelectionState()
    bulk.toggle('t1')
    expect(bulk.selectRange(['t1', 't2', 't3', 't4'], 't3')).toEqual(['t1', 't2', 't3'])

    const theme = new ThemeComparePreviewController('dark-ocean')
    theme.setHoveredTheme('solar-warm')
    expect(theme.renderedThemeId).toBe('solar-warm')
    theme.setAltHeld(true)
    expect(theme.renderedThemeId).toBe('dark-ocean')

    const reconnect = new CarriedTurnReconnectTracker()
    reconnect.recordEvent('t1', 5)
    const outcome = reconnect.reconcileAfterReconnect(
      't1',
      {
        taskId: 't1',
        runId: 'r1',
        status: 'completed',
        lastEventId: 8,
        storedAnswer: 'Done!',
        updatedAt: '2026-12-11T17:30:00.000Z',
      },
      0,
    )
    expect(outcome).toEqual({ action: 'apply_stored_answer', storedAnswer: 'Done!' })
    expect(reconnect.getLastSeenEventId('t1')).toBe(8)
  })
})
