import type { IncomingMessage } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  botLookAroundConfigSchema,
  decode,
  maxValue,
  minValue,
  mutableStruct,
  uuidSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { threadStartAcknowledgement } from './thread-start.js'

const idReq = mutableStruct({ id: uuidSchema })
const botIdReq = mutableStruct({ botId: maxValue(minValue(Schema.String, 1), 200) })

export function botSuggestionsRoute(
  request: IncomingMessage,
  path: string,
  agentAccess: boolean,
  deviceId: string,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (agentAccess) {
        throw new HttpError(403, 'Suggestions are managed from a paired human client.')
      }
      const raw = yield* serviceResult(body(request, 64 * 1024))

      if (path === '/api/bot-suggestions/list') {
        const input = decode(
          mutableStruct({ botId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)) }),
          raw,
        )
        return { suggestions: s.botSuggestions.list(input.botId) }
      }
      if (path === '/api/bot-suggestions/config/get') {
        const { botId } = decode(botIdReq, raw)
        return { config: s.botSuggestions.getConfig(botId) }
      }
      if (path === '/api/bot-suggestions/config/set') {
        const input = decode(
          mutableStruct({
            botId: maxValue(minValue(Schema.String, 1), 200),
            config: botLookAroundConfigSchema,
          }),
          raw,
        )
        const config = s.botSuggestions.setConfig(input.botId, input.config)
        s.activity.add(
          'task',
          input.botId,
          config.enabled ? 'Enabled Look around' : 'Disabled Look around',
        )
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { config })
      }
      if (path === '/api/bot-suggestions/accept') {
        const { id } = decode(idReq, raw)
        const suggestion = s.botSuggestions.get(id)
        if (!suggestion) throw new HttpError(404, 'Suggestion not found.')
        // Promote suggestion directly into a Bot Work Item in one tap!
        const item = s.botItems.create(
          {
            botId: suggestion.botId,
            title: suggestion.title,
            description: suggestion.why,
            status: 'planned',
            links: suggestion.link
              ? [{ kind: 'url', target: suggestion.link, label: 'Source link' }]
              : [],
          },
          { kind: 'owner', id: deviceId },
        )
        const updated = s.botSuggestions.markAccepted(id, item.id)
        s.activity.add(
          'task',
          suggestion.botId,
          `Promoted suggestion "${suggestion.title}" to Bot item #${item.number}`,
        )
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { suggestion: updated, item })
      }
      if (path === '/api/bot-suggestions/dismiss') {
        const { id } = decode(idReq, raw)
        const updated = s.botSuggestions.dismiss(id)
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { suggestion: updated })
      }
      if (path === '/api/bot-suggestions/restore') {
        const { id } = decode(idReq, raw)
        const updated = s.botSuggestions.restore(id)
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { suggestion: updated })
      }

      throw new HttpError(404, 'Unknown Bot suggestions endpoint.')
    }),
  )
}
