import { describe, expect, it } from 'vite-plus/test'
import { runtimeDictationBridge } from './runtime-dictation'
import type { WorkspaceRequest } from './workspace/context'

function pcmChunk(bytes: number) {
  const chunk = new Uint8Array(bytes)
  chunk.fill(7)
  return chunk.buffer
}

describe('runtimeDictationBridge', () => {
  it('streams PCM chunks and emits live preview updates when livePreviewSupported is true', async () => {
    const calls: Array<{ path: string; input: unknown }> = []
    const previews: unknown[] = []
    const request = (async (path: string, input: unknown) => {
      calls.push({ path, input })
      if (path === '/api/dictation/status') {
        return {
          engine: true,
          model: true,
          modelId: 'nemotron-unified',
          installing: false,
          engineVersion: '1.0.0',
        }
      }
      if (path === '/api/dictation/stream/start') return { ok: true }
      if (path === '/api/dictation/stream/feed') return { text: 'hello world' }
      if (path === '/api/dictation/stream/finish') return { text: 'hello world!' }
      throw new Error(`Unexpected path: ${path}`)
    }) as WorkspaceRequest

    const bridge = runtimeDictationBridge(request, 'task-1', 'nemotron-unified', true)
    const unsubscribe = bridge.subscribe('rec-1', (update) => previews.push(update))

    await bridge.start('rec-1', 'en-US')
    await bridge.feed('rec-1', pcmChunk(10_240))
    const finalText = await bridge.finish('rec-1')
    unsubscribe()

    expect(finalText).toBe('hello world!')
    expect(previews).toEqual([{ type: 'text', text: 'hello world' }])
    expect(calls.map((call) => call.path)).toEqual([
      '/api/dictation/status',
      '/api/dictation/stream/start',
      '/api/dictation/stream/feed',
      '/api/dictation/stream/finish',
    ])
    expect(calls[1]?.input).toEqual({
      id: 'rec-1',
      taskId: 'task-1',
      language: 'en-US',
      modelId: 'nemotron-unified',
    })
  })

  it('falls back to batch /api/dictation/transcribe on older runtimes without live preview', async () => {
    const calls: Array<{ path: string; input: unknown }> = []
    const request = (async (path: string, input: unknown) => {
      calls.push({ path, input })
      if (path === '/api/dictation/status') {
        return {
          engine: true,
          model: true,
          modelId: 'cohere-2.0',
          installing: false,
          engineVersion: '1.0.0',
        }
      }
      if (path === '/api/dictation/transcribe') return { text: 'batch transcript' }
      throw new Error(`Unexpected path: ${path}`)
    }) as WorkspaceRequest

    const bridge = runtimeDictationBridge(request, 'task-1', 'cohere-2.0', false)
    await bridge.start('rec-2', 'auto')
    await bridge.feed('rec-2', pcmChunk(10_240))
    const finalText = await bridge.finish('rec-2')

    expect(finalText).toBe('batch transcript')
    expect(calls.map((call) => call.path)).toEqual([
      '/api/dictation/status',
      '/api/dictation/transcribe',
    ])
  })
})
