import { describe, expect, it, vi } from 'vite-plus/test'
import {
  decideInterruptedDictation,
  evaluateDictationDestination,
  resolvePendingDictationChoice,
  type DictationRoute,
} from './runtime-dictation-recovery'

const routeA: DictationRoute = {
  runtimeId: 'host-a',
  computerName: 'Mac Studio A',
  modelId: 'whisper-v3-turbo',
  draftKey: 'draft:host-a:thread-1',
  taskId: 'thread-1',
}

describe('runtime dictation interruption and destination checks (#51, #52)', () => {
  it('retains interrupted recording locally without sending audio until user chooses Resume or Discard (#51)', async () => {
    const decision = decideInterruptedDictation({
      retainLocalOnInterrupt: true,
      id: 'rec-1',
      uri: 'file:///cache/rec-1.wav',
      size: 24_000,
      language: 'en-US',
      origin: routeA,
      now: 1_700_000_000_000,
    })
    expect(decision.action).toBe('retain-local')
    if (decision.action !== 'retain-local') return

    type Ports = Parameters<typeof resolvePendingDictationChoice>[2]
    const transcribeOnOrigin = vi.fn<Ports['transcribeOnOrigin']>(async () => ({
      text: 'Recovered dictation text',
    }))
    const deliverToOriginDraft = vi.fn<Ports['deliverToOriginDraft']>()
    const deleteLocalFile = vi.fn<Ports['deleteLocalFile']>()

    // While pending choice, nothing has been uploaded.
    expect(transcribeOnOrigin).not.toHaveBeenCalled()

    // Choice 1: Discard deletes local recording and sends zero audio.
    const discarded = await resolvePendingDictationChoice(decision.pending, 'discard', {
      readBase64: async () => 'AAAA',
      deleteLocalFile,
      transcribeOnOrigin,
      deliverToOriginDraft,
    })
    expect(discarded.transcribed).toBe(false)
    expect(transcribeOnOrigin).not.toHaveBeenCalled()
    expect(deliverToOriginDraft).not.toHaveBeenCalled()
    expect(deleteLocalFile).toHaveBeenCalledWith('file:///cache/rec-1.wav')

    // Choice 2: Resume sends to original route, delivers to intended draft, and cleans up local file.
    deleteLocalFile.mockClear()
    const resumed = await resolvePendingDictationChoice(decision.pending, 'resume-origin', {
      readBase64: async () => 'AUDIO_BASE64',
      deleteLocalFile,
      transcribeOnOrigin,
      deliverToOriginDraft,
    })
    expect(resumed).toEqual({ transcribed: true, text: 'Recovered dictation text' })
    expect(transcribeOnOrigin).toHaveBeenCalledTimes(1)
    expect(transcribeOnOrigin).toHaveBeenCalledWith(routeA, {
      id: 'rec-1',
      language: 'en-US',
      data: 'AUDIO_BASE64',
    })
    expect(deliverToOriginDraft).toHaveBeenCalledWith(
      'draft:host-a:thread-1',
      'Recovered dictation text',
    )
    expect(deleteLocalFile).toHaveBeenCalledWith('file:///cache/rec-1.wav')
  })

  it('blocks audio upload to computer B after switching computers and transcribes only on A once confirmed (#52)', async () => {
    const checkAfterSwitch = evaluateDictationDestination(routeA, {
      runtimeId: 'host-b',
      computerName: 'Linux Box B',
      modelId: 'whisper-v3-turbo',
    })
    expect(checkAfterSwitch.action).toBe('confirm-destination')

    // Also requires confirmation when the transcription model changed on the same computer.
    const checkAfterModelChange = evaluateDictationDestination(routeA, {
      runtimeId: 'host-a',
      computerName: 'Mac Studio A',
      modelId: 'cohere-2.0',
    })
    expect(checkAfterModelChange.action).toBe('confirm-destination')

    // Confirming A uploads strictly to A and never calls B.
    const uploadedHosts: string[] = []
    const deliveredDrafts: Array<{ draftKey: string; text: string }> = []
    const deleted: string[] = []

    const pending = {
      id: 'rec-2',
      reason: 'destination-changed' as const,
      uri: 'file:///cache/rec-2.wav',
      size: 12_000,
      language: 'auto' as const,
      origin: routeA,
      currentDestination: {
        runtimeId: 'host-b',
        computerName: 'Linux Box B',
        modelId: 'whisper-v3-turbo' as const,
      },
      createdAt: 1_700_000_000_000,
    }

    await resolvePendingDictationChoice(pending, 'resume-origin', {
      readBase64: async () => 'BYTES',
      deleteLocalFile: (uri) => {
        deleted.push(uri)
      },
      transcribeOnOrigin: async (route) => {
        uploadedHosts.push(route.runtimeId)
        return { text: 'For draft A' }
      },
      deliverToOriginDraft: (draftKey, text) => {
        deliveredDrafts.push({ draftKey, text })
      },
    })

    expect(uploadedHosts).toEqual(['host-a'])
    expect(deliveredDrafts).toEqual([{ draftKey: 'draft:host-a:thread-1', text: 'For draft A' }])
    expect(deleted).toEqual(['file:///cache/rec-2.wav'])
  })
})
