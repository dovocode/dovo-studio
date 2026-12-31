import { useMemo } from 'react'
import {
  dictationStatusSchema,
  runtimeDictationResultSchema,
  runtimeDictationStreamFeedResultSchema,
  responses,
  type DesktopDictationBridge,
  type DictationLanguage,
  type DictationModelId,
  type DictationUpdate,
} from '@dovo/protocol'
import type { WorkspaceRequest } from './workspace/context'

const STREAM_CHUNK_BYTES = 10_240 // ~320 ms at 16 kHz mono Int16

function chunksToBase64(chunks: readonly Uint8Array[]) {
  let binary = ''
  for (const chunk of chunks)
    for (let at = 0; at < chunk.length; at += 8192)
      binary += String.fromCharCode(...chunk.subarray(at, at + 8192))
  return btoa(binary)
}

/** Audio goes only to the chosen computer. Uses streaming live preview when supported, else batch. */
export function runtimeDictationBridge(
  request: WorkspaceRequest,
  taskId: string | undefined,
  defaultModelId?: DictationModelId,
  livePreviewSupported = false,
): DesktopDictationBridge {
  const listeners = new Map<string, Set<(update: DictationUpdate) => void>>()
  const sessions = new Map<
    string,
    {
      chunks: Uint8Array[]
      bufferedBytes: number
      bytes: number
      language: DictationLanguage
      modelId?: DictationModelId
      streaming: boolean
      lastPreview: string
      cancelled: boolean
    }
  >()
  const emitPreview = (id: string, text: string) => {
    const subs = listeners.get(id)
    if (!subs?.size) return
    for (const listener of subs) listener({ type: 'text', text })
  }
  const flushStream = async (id: string, session: NonNullable<ReturnType<typeof sessions.get>>) => {
    if (!session.chunks.length || session.cancelled) return
    const payload = chunksToBase64(session.chunks)
    session.chunks = []
    session.bufferedBytes = 0
    const result = await request(
      '/api/dictation/stream/feed',
      { id, data: payload },
      runtimeDictationStreamFeedResultSchema,
    )
    if (session.cancelled) throw new Error('Recording was cancelled.')
    if (result.text && result.text !== session.lastPreview) {
      session.lastPreview = result.text
      emitPreview(id, result.text)
    }
  }
  return {
    status: (modelId) => {
      const target = modelId ?? defaultModelId
      return request(
        '/api/dictation/status',
        target ? { modelId: target } : {},
        dictationStatusSchema,
      )
    },
    install: async (id, modelId, languages) => {
      const target = modelId ?? defaultModelId
      await request(
        '/api/dictation/install',
        {
          id,
          ...(target ? { modelId: target } : {}),
          ...(languages?.length ? { languages } : {}),
        },
        dictationStatusSchema,
      )
    },
    start: async (id, language, _provider, modelId) => {
      if (sessions.size) throw new Error('Finish the current recording first.')
      const target = modelId ?? defaultModelId
      const session = {
        chunks: [] as Uint8Array[],
        bufferedBytes: 0,
        bytes: 0,
        language,
        modelId: target,
        streaming: livePreviewSupported,
        lastPreview: '',
        cancelled: false,
      }
      sessions.set(id, session)
      try {
        const status = await request(
          '/api/dictation/status',
          target ? { modelId: target } : {},
          dictationStatusSchema,
        )
        if (!status.engine || !status.model)
          throw new Error('Download the speech model on this computer in Speech settings first.')
        if (session.cancelled || sessions.get(id) !== session)
          throw new Error('Recording was cancelled.')
        if (session.streaming) {
          await request(
            '/api/dictation/stream/start',
            {
              id,
              ...(taskId ? { taskId } : {}),
              language,
              ...(target ? { modelId: target } : {}),
            },
            responses.ok,
          )
          if (session.cancelled || sessions.get(id) !== session)
            throw new Error('Recording was cancelled.')
        }
      } catch (cause) {
        if (sessions.get(id) === session) sessions.delete(id)
        throw cause
      }
    },
    feed: async (id, pcm) => {
      const session = sessions.get(id)
      if (!session || session.cancelled) throw new Error('Recording was cancelled.')
      session.bytes += pcm.byteLength
      if (session.bytes > 9600000) throw new Error('Record at most five minutes.')
      session.chunks.push(new Uint8Array(pcm))
      session.bufferedBytes += pcm.byteLength
      if (session.streaming && session.bufferedBytes >= STREAM_CHUNK_BYTES) {
        await flushStream(id, session)
      }
    },
    finish: async (id) => {
      const session = sessions.get(id)
      if (!session || session.cancelled) throw new Error('Recording was cancelled.')
      try {
        if (session.streaming) {
          await flushStream(id, session)
          const result = await request(
            '/api/dictation/stream/finish',
            { id },
            runtimeDictationResultSchema,
          )
          if (session.cancelled) throw new Error('Recording was cancelled.')
          return result.text
        }
        const data = chunksToBase64(session.chunks)
        session.chunks = []
        session.bufferedBytes = 0
        const result = await request(
          '/api/dictation/transcribe',
          {
            id,
            ...(taskId ? { taskId } : {}),
            language: session.language,
            ...(session.modelId ? { modelId: session.modelId } : {}),
            format: 'pcm',
            data,
          },
          runtimeDictationResultSchema,
        )
        if (session.cancelled) throw new Error('Recording was cancelled.')
        return result.text
      } finally {
        sessions.delete(id)
      }
    },
    subscribe: (id, listener) => {
      let set = listeners.get(id)
      if (!set) {
        set = new Set()
        listeners.set(id, set)
      }
      set.add(listener)
      return () => {
        set?.delete(listener)
        if (set?.size === 0) listeners.delete(id)
      }
    },
    cancel: async (id) => {
      const session = sessions.get(id)
      if (session) {
        session.cancelled = true
        session.chunks = []
        session.bufferedBytes = 0
        sessions.delete(id)
      }
      await request('/api/dictation/cancel', { id }, responses.ok)
    },
  }
}

export function useRuntimeDictationBridge(
  request: WorkspaceRequest,
  taskId: string | undefined,
  scope: string,
  modelId?: DictationModelId,
  livePreviewSupported = false,
) {
  return useMemo(
    () => runtimeDictationBridge(request, taskId, modelId, livePreviewSupported),
    [request, taskId, scope, modelId, livePreviewSupported],
  )
}
