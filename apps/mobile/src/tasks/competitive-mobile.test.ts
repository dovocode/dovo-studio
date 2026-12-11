import { describe, expect, it } from 'vite-plus/test'
import { InstantBlankChatController, StagedUploadCoordinator } from '@dovo/client-runtime'
import { isStandaloneVoiceSendCommand, transitionBotAskState } from '@dovo/protocol'

describe('competitive mobile flows', () => {
  it('supports instant blank mobile chat, send-while-uploading, voice send, and bot ask delivery', () => {
    const blank = new InstantBlankChatController('mobile-draft-1')
    blank.queueFirstMessage('Check CI logs')
    expect(blank.bindHostTask('task-42')).toEqual({
      taskId: 'task-42',
      flushMessage: 'Check CI logs',
    })

    const uploads = new StagedUploadCoordinator()
    const now = '2026-12-11T17:35:00.000Z'
    uploads.upsert({
      id: 'att-1',
      clientAttachmentId: 'client-1',
      draftId: 'mobile-draft-1',
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 4096,
      state: 'uploading',
      createdAt: now,
      updatedAt: now,
    })
    expect(uploads.requestSendWhileUploading('mobile-draft-1', 'See attached').dispatchNow).toBe(
      false,
    )
    uploads.upsert({
      id: 'att-1',
      clientAttachmentId: 'client-1',
      draftId: 'mobile-draft-1',
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 4096,
      state: 'ready',
      createdAt: now,
      updatedAt: now,
    })
    expect(uploads.consumeReadySend('mobile-draft-1')?.attachments).toHaveLength(1)

    expect(isStandaloneVoiceSendCommand('send it')).toBe(true)
    const ask = transitionBotAskState(
      {
        id: 'ask-1',
        botId: 'bot-1',
        taskId: 'task-42',
        prompt: 'Deploy?',
        state: 'waiting',
        createdAt: now,
      },
      'delivered',
      now,
    )
    expect(ask.state).toBe('delivered')
  })
})
