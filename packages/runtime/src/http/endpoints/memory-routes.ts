import type { IncomingMessage } from 'node:http'
import { Schema, Effect } from 'effect'
import {
  decode,
  strictStruct,
  memoryConfigureSchema,
  botMemoryRequestSchema,
  botHistorySearchSchema,
  botSkillSourcesInputSchema,
  botMemoryConfigureSchema,
  botMemoryClearSchema,
  memoryBulkDeleteSchema,
  memoryDeleteSchema,
  memoryListRequestSchema,
  memoryReadSchema,
  memoryMetadataSchema,
  memoryScopeSchema,
  memoryWriteSchema,
} from '@dovo/protocol'
import { botSkillSources } from '../../agent-tools/bot-skills.js'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'

export function memoryRoute(request: IncomingMessage, path: string, owner: boolean) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const input = yield* serviceResult(body(request, 100_000))
      if (path === '/api/memory/agent/history') {
        if (!owner) throw new HttpError(403, 'Agent memory access requires the runtime owner token')
        if (
          input &&
          typeof input === 'object' &&
          'action' in input &&
          input.action === 'skill_sources'
        ) {
          const { taskId, ...value } = decode(
            strictStruct({
              taskId: botHistorySearchSchema.fields.taskId,
              ...botSkillSourcesInputSchema.fields,
            }),
            input,
          )
          return botSkillSources(s, taskId, value)
        }
        const value = decode(botHistorySearchSchema, input)
        return s.memory.searchBotHistory(value.taskId, value.query)
      }
      if (path.startsWith('/api/memory/bot-review/')) {
        if (path.endsWith('/save')) {
          const value = decode(botMemoryConfigureSchema, input)
          return s.botMemoryReview.configure(value.botId, value.expectedRevision, value.enabled)
        }
        if (path.endsWith('/clear')) {
          const value = decode(botMemoryClearSchema, input)
          return s.botMemoryReview.clear(value.botId, value.expectedRevision)
        }
        const value = decode(botMemoryRequestSchema, input)
        if (path.endsWith('/read')) return s.botMemoryReview.status(value.botId)
        if (path.endsWith('/run')) {
          yield* serviceResult(s.botMemoryReview.review(value.botId))
          return s.botMemoryReview.status(value.botId)
        }
        throw new HttpError(404, 'Unknown memory review action')
      }
      if (path === '/api/memory/projects/read') return s.memory.projects()
      if (path === '/api/memory/settings/read') return s.memory.settings()
      if (path === '/api/memory/settings/save')
        return s.memory.configure(decode(memoryConfigureSchema, input))
      if (path.startsWith('/api/memory/agent/')) {
        if (!owner) throw new HttpError(403, 'Agent memory access requires the runtime owner token')
        const base = { taskId: Schema.String, scope: memoryScopeSchema }
        const operation = path.slice('/api/memory/agent/'.length)
        if (operation === 'list') {
          const value = decode(
            strictStruct({
              ...base,
              query: memoryListRequestSchema.fields.query,
              offset: memoryListRequestSchema.fields.offset,
            }),
            input,
          )
          const scope = s.memory.agentScope(value.taskId, value.scope)
          const result = s.memory.list({ ...scope, query: value.query, offset: value.offset }, true)
          return {
            ...result,
            entries: result.entries.map((entry) => decode(memoryMetadataSchema, entry)),
          }
        }
        if (operation === 'read') {
          const value = decode(strictStruct({ ...base, key: memoryReadSchema.fields.key }), input)
          const memory = s.memory.read(
            {
              ...s.memory.agentScope(value.taskId, value.scope),
              key: value.key,
            },
            true,
          )
          if (memory.expiresAt && Date.parse(memory.expiresAt) <= Date.now())
            throw new HttpError(
              404,
              'This note has expired. Ask the human to review it before reuse.',
            )
          return { memory }
        }
        if (operation === 'write') {
          const value = decode(
            strictStruct({
              ...base,
              key: memoryWriteSchema.fields.key,
              content: memoryWriteSchema.fields.content,
              expectedRevision: memoryWriteSchema.fields.expectedRevision,
              expiresAt: memoryWriteSchema.fields.expiresAt,
            }),
            input,
          )
          const task = value.scope === 'bot' ? s.store.task(value.taskId) : undefined
          const latestUserText =
            task?.messages
              .slice()
              .reverse()
              .find((m) => m.role === 'user')?.text ?? ''
          const contentWords = value.content
            .toLowerCase()
            .replace(/[^a-z0-9_/-]+/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 4)
          const ownerRequested =
            contentWords.length > 0 &&
            contentWords.some((word) => latestUserText.toLowerCase().includes(word)) &&
            /\b(remember|save|note|prefer|always|never|keep|record)\b/i.test(latestUserText)
          return {
            memory: s.memory.write(
              {
                ...value,
                ...s.memory.agentScope(value.taskId, value.scope, true),
              },
              { actor: 'agent', ownerRequested },
            ),
          }
        }
        if (operation === 'delete') {
          const value = decode(
            strictStruct({
              ...base,
              key: memoryDeleteSchema.fields.key,
              expectedRevision: memoryDeleteSchema.fields.expectedRevision,
            }),
            input,
          )
          return s.memory.remove({
            ...value,
            ...s.memory.agentScope(value.taskId, value.scope, true),
          })
        }
      }
      if (path === '/api/memory/list') return s.memory.list(decode(memoryListRequestSchema, input))
      if (path === '/api/memory/read')
        return { memory: s.memory.read(decode(memoryReadSchema, input)) }
      if (path === '/api/memory/versions') return s.memory.versions(decode(memoryReadSchema, input))
      if (path === '/api/memory/write')
        return { memory: s.memory.write(decode(memoryWriteSchema, input)) }
      if (path === '/api/memory/delete') return s.memory.remove(decode(memoryDeleteSchema, input))
      if (path === '/api/memory/bulk-delete') {
        const value = decode(memoryBulkDeleteSchema, input)
        return s.memory.bulkRemove(
          { scope: value.scope, repositoryId: value.repositoryId, botId: value.botId },
          value.items,
        )
      }
      throw new HttpError(404, 'Unknown memory action')
    }),
  )
}
