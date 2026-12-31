import type { IncomingMessage } from 'node:http'
import { Schema, Effect } from 'effect'
import {
  decode,
  dictationModelIdSchema,
  mutableStruct,
  maxValue,
  minValue,
  runtimeDictationInputSchema,
  runtimeDictationStreamFeedSchema,
  runtimeDictationStreamFinishSchema,
  runtimeDictationStreamStartSchema,
  tinyAsrLanguagesSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'

const sessionSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 100),
  modelId: Schema.optional(dictationModelIdSchema),
  languages: Schema.optional(tinyAsrLanguagesSchema),
})
const statusSchema = mutableStruct({
  modelId: Schema.optional(dictationModelIdSchema),
})
export function dictationRoute(request: IncomingMessage, path: string, token: string) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      // Speech is a paired human operation; agent run tokens cannot send audio or install models.
      const device = s.devices.authenticate(token)
      if (request.method !== 'POST') throw new HttpError(405, 'Use POST')
      if (path === '/api/dictation/status') {
        const raw = yield* serviceResult(body(request).catch(() => ({})))
        const input = decode(statusSchema, raw && typeof raw === 'object' ? raw : {})
        return {
          ...(yield* serviceResult(s.dictation.engine.status(input.modelId))),
          ...s.dictation.residency(),
        }
      }
      if (path === '/api/dictation/unload') {
        return yield* serviceResult(s.dictation.unload())
      }
      const controller = new AbortController()
      const abort = () => controller.abort()
      request.on('aborted', abort)
      request.socket.on('close', abort)
      const unsubscribe = s.devices.subscribeRevoked((id) => {
        if (id === device.id) abort()
      })
      try {
        if (path === '/api/dictation/cancel') {
          const input = decode(sessionSchema, yield* serviceResult(body(request)))
          yield* serviceResult(s.dictation.cancel(device.id, input.id))
          return { ok: true }
        }
        if (path === '/api/dictation/install') {
          const input = decode(sessionSchema, yield* serviceResult(body(request)))
          yield* serviceResult(
            s.dictation.run(device.id, input.id, controller.signal, (signal) =>
              s.dictation.engine.install(signal, input.modelId, input.languages),
            ),
          )
          return yield* serviceResult(s.dictation.engine.status(input.modelId))
        }
        if (path === '/api/dictation/stream/start') {
          const input = decode(
            runtimeDictationStreamStartSchema,
            yield* serviceResult(body(request)),
          )
          if (input.taskId !== undefined) s.store.taskSummary(input.taskId)
          let revokeUnsub: (() => void) | undefined
          revokeUnsub = s.devices.subscribeRevoked((id) => {
            if (id === device.id) void s.dictation.cancel(device.id, input.id)
          })
          try {
            const result = yield* serviceResult(
              s.dictation.startStream(
                device.id,
                input,
                AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
                () => revokeUnsub?.(),
              ),
            )
            s.devices.authenticate(token)
            return result
          } catch (cause) {
            revokeUnsub?.()
            throw cause
          }
        }
        if (path === '/api/dictation/stream/feed') {
          const input = decode(
            runtimeDictationStreamFeedSchema,
            yield* serviceResult(body(request, 1024 * 1024)),
          )
          const result = yield* serviceResult(s.dictation.feedStream(device.id, input))
          s.devices.authenticate(token)
          return result
        }
        if (path === '/api/dictation/stream/finish') {
          const input = decode(
            runtimeDictationStreamFinishSchema,
            yield* serviceResult(body(request)),
          )
          const result = yield* serviceResult(
            s.dictation.finishStream(
              device.id,
              input,
              AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
            ),
          )
          s.devices.authenticate(token)
          return result
        }
        if (path === '/api/dictation/transcribe') {
          const input = decode(
            runtimeDictationInputSchema,
            yield* serviceResult(body(request, 13 * 1024 * 1024)),
          )
          if (input.taskId !== undefined) s.store.taskSummary(input.taskId)
          const result = yield* serviceResult(
            s.dictation.transcribe(
              device.id,
              input,
              AbortSignal.any([controller.signal, AbortSignal.timeout(270000)]),
            ),
          )
          s.devices.authenticate(token)
          return result
        }
        throw new HttpError(404, 'Speech operation not found')
      } finally {
        unsubscribe()
        request.off('aborted', abort)
        request.socket.off('close', abort)
      }
    }),
  )
}
