import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  botItemCreateRequestSchema,
  botItemEventsRequestSchema,
  botItemListRequestSchema,
  botItemReassignRequestSchema,
  botItemResolveRequestSchema,
  botItemUpdateRequestSchema,
  decode,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { threadStartAcknowledgement } from './thread-start.js'
import { reconcileBotItemAutoWaits } from '../../agents/tasks/bot-item-auto-wait.js'

/** Human-only Bot Work Items routes (`/api/bot-items/*`). Run tokens never reach these routes. */
export function botItemsRoute(
  request: IncomingMessage,
  path: string,
  agentAccess: boolean,
  deviceId: string,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (agentAccess) {
        throw new HttpError(403, 'Bot items are managed from a paired human client.')
      }
      const raw = yield* serviceResult(body(request, 256 * 1024))

      if (path === '/api/bot-items/list') {
        const input = decode(botItemListRequestSchema, raw)
        reconcileBotItemAutoWaits(s.botItems, s.store.get().tasks, s.jobs.list())
        return { items: s.botItems.list(input.botId) }
      }

      if (path === '/api/bot-items/events') {
        const input = decode(botItemEventsRequestSchema, raw)
        const item = s.botItems.get(input.id)
        if (!item) throw new HttpError(404, 'Bot item not found.')
        return { item, events: s.botItems.events(input.id) }
      }

      if (path === '/api/bot-items/create') {
        const input = decode(botItemCreateRequestSchema, raw)
        const botTask = s.store
          .get()
          .tasks.find((t) => t.id === input.botId && t.bot && !t.archivedAt)
        if (!botTask) {
          throw new HttpError(404, 'Target Bot not found on this computer.', {
            mutationRejected: true,
          })
        }
        const item = s.botItems.create(input, { kind: 'owner', id: deviceId })
        s.activity.add('task', input.botId, `Created Bot item #${item.number}: ${item.title}`)
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { item })
      }

      if (path === '/api/bot-items/update') {
        const input = decode(botItemUpdateRequestSchema, raw)
        const item = s.botItems.update(
          input.id,
          input.expectedRevision,
          {
            title: input.title,
            description: input.description,
            doneMeans: input.doneMeans,
            status: input.status,
            waitState: input.waitState,
            needsYou: input.needsYou,
            links: input.links,
          },
          { kind: 'owner', id: deviceId },
        )
        s.activity.add('task', item.botId, `Updated Bot item #${item.number} (${item.status})`)
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { item })
      }

      if (path === '/api/bot-items/resolve') {
        const input = decode(botItemResolveRequestSchema, raw)
        const { item, resolutionSummary } = s.botItems.resolve(
          input.id,
          input.expectedRevision,
          {
            selectedValues: input.selectedValues,
            comment: input.comment,
            nextStatus: input.nextStatus,
          },
          deviceId,
        )
        s.activity.add(
          'task',
          item.botId,
          `Resolved Bot item #${item.number}: ${resolutionSummary}`,
        )
        // Notify the owning Bot with an explicit owner resolution message so work continues cleanly.
        const botTask = s.store
          .get()
          .tasks.find((t) => t.id === item.botId && t.bot && !t.archivedAt)
        if (botTask && item.status === 'in-progress') {
          const prompt = [
            `Owner resolved Bot Item #${item.number} (${item.title}):`,
            resolutionSummary,
            'Continue executing the item according to this decision.',
          ].join('\n\n')
          void s.tasks.send(
            item.botId,
            `bot-item-resolve:${item.id}:${item.revision}`,
            prompt,
            [],
            { kind: 'user' },
          )
        }
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { item })
      }

      if (path === '/api/bot-items/reassign') {
        const input = decode(botItemReassignRequestSchema, raw)
        if (input.assignee.kind === 'bot') {
          const targetBotId = input.assignee.botId
          const targetBot = s.store
            .get()
            .tasks.find((t) => t.id === targetBotId && t.bot && !t.archivedAt)
          if (!targetBot) {
            throw new HttpError(404, 'Destination Bot not found on this computer.', {
              mutationRejected: true,
            })
          }
        }
        const { item, emitHandoffWakeup, previousBotId } = s.botItems.reassign(
          input.id,
          input.expectedRevision,
          input.assignee,
          deviceId,
          input.note,
        )
        s.activity.add(
          'task',
          item.botId,
          input.assignee.kind === 'owner'
            ? `Assigned Bot item #${item.number} to owner`
            : `Reassigned Bot item #${item.number} to Bot ${item.botId}`,
        )
        if (emitHandoffWakeup && input.assignee.kind === 'bot') {
          // Structured handoff strictly carries item data only — never source Bot private memory.
          const handoffText = [
            `Handoff: Bot Item #${item.number} — ${item.title}`,
            item.description ? `Description: ${item.description}` : '',
            item.doneMeans ? `Done means: ${item.doneMeans}` : '',
            input.note?.trim() ? `Owner handoff note: ${input.note.trim()}` : '',
            item.links.length
              ? `Links:\n${item.links.map((l) => `- [${l.kind}] ${l.label}: ${l.target}`).join('\n')}`
              : '',
            `Reassigned from Bot ${previousBotId}. Use bot_item to track status and updates.`,
          ]
            .filter(Boolean)
            .join('\n\n')
          void s.tasks.send(
            item.botId,
            `bot-item-handoff:${item.id}:${item.revision}:${randomUUID().slice(0, 8)}`,
            handoffText,
            [],
            { kind: 'system', label: `Handoff: Bot item #${item.number}` },
          )
        }
        s.store.bumpRevision()
        return threadStartAcknowledgement(s, { item, emitHandoffWakeup })
      }

      throw new HttpError(404, 'Unknown Bot items endpoint.')
    }),
  )
}
