import type { IncomingMessage } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  botProactiveRuleSchema,
  botSuggestionFeedbackKindSchema,
  createThreadGroupSchema,
  decode,
  evaluateRoutineConditionSample,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  routineConditionTestRequestSchema,
  updateThreadGroupSchema,
  uuidSchema,
  type BotDigestEntry,
  type BotDigestPreview,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { draftAutomationFromPrompt } from '../../jobs/builder-chat.js'
import type { Services } from '../../services.js'

const idReq = mutableStruct({ id: uuidSchema })

const suggestionFeedbackReq = mutableStruct({
  id: uuidSchema,
  feedback: botSuggestionFeedbackKindSchema,
  ruleText: Schema.optional(maxValue(Schema.String, 300)),
})

const proactiveRulesReq = mutableStruct({
  botId: maxValue(minValue(Schema.String, 1), 200),
  rules: maxValue(mutableArray(botProactiveRuleSchema), 50),
})

const draftAutomationReq = mutableStruct({
  prompt: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 4000),
  existingName: Schema.optional(maxValue(Schema.String, 120)),
  botId: Schema.optional(maxValue(Schema.String, 200)),
  repositoryId: Schema.optional(maxValue(Schema.String, 200)),
})

const browserTakeoverReq = mutableStruct({
  resourceId: maxValue(minValue(Schema.String, 1), 400),
  active: Schema.Boolean,
  reason: Schema.optional(maxValue(Schema.String, 200)),
})

const localMessagingIngestReq = mutableStruct({
  botId: maxValue(minValue(Schema.String, 1), 200),
  connector: Schema.Literals(['whatsapp-local', 'signal-local']),
  deliveryId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  externalUserId: maxValue(minValue(Schema.String, 1), 200),
  senderName: maxValue(minValue(Schema.String, 1), 160),
  text: maxValue(minValue(Schema.String, 1), 8000),
  isOwner: Schema.optional(Schema.Boolean),
})

const browserHistoryImportReq = mutableStruct({
  dovoProfileId: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  sourceBrowser: maxValue(minValue(Schema.String, 1), 80),
  bookmarks: Schema.optional(
    maxValue(
      mutableArray(
        mutableStruct({
          title: maxValue(Schema.String, 240),
          url: maxValue(Schema.String, 2048),
        }),
      ),
      500,
    ),
  ),
  history: Schema.optional(
    maxValue(
      mutableArray(
        mutableStruct({
          title: maxValue(Schema.String, 240),
          url: maxValue(Schema.String, 2048),
          visitedAt: Schema.optional(Schema.String),
        }),
      ),
      500,
    ),
  ),
})

/** Build a read-only Chief-of-Staff briefing preview across all Bots on this runtime. */
export function buildBotDigestPreview(s: Services): BotDigestPreview {
  const generatedAt = new Date().toISOString()
  const bots = s.store.get().tasks.filter((t) => t.bot && !t.archivedAt && !t.replica)
  const openSuggestions = s.botSuggestions.list().filter((item) => item.status === 'open')
  const waitingItems = s.botItems.list().filter((item) => item.status === 'waiting')

  const entries: BotDigestEntry[] = []
  const lines: string[] = [`# Bot Digest (${generatedAt.slice(0, 16).replace('T', ' ')} UTC)`]

  for (const bot of bots) {
    const botSug = openSuggestions.filter((item) => item.botId === bot.id)
    const botWait = waitingItems.filter((item) => item.botId === bot.id)
    if (!botSug.length && !botWait.length) continue
    const highlights = [
      ...botSug.slice(0, 5).map((item) => `Suggestion: ${item.title}`),
      ...botWait.slice(0, 5).map((item) => `Waiting: ${item.title}`),
    ].slice(0, 10)
    entries.push({
      botId: bot.id,
      botName: bot.title,
      openSuggestions: botSug.length,
      waitingItems: botWait.length,
      highlights,
    })
    lines.push('', `## ${bot.title} (${botSug.length} suggestions, ${botWait.length} waiting)`)
    for (const highlight of highlights) lines.push(`- ${highlight}`)
  }

  if (!entries.length) {
    lines.push('', 'All Bots are quiet. No open suggestions or waiting work items.')
  }

  return {
    generatedAt,
    totalOpenSuggestions: openSuggestions.length,
    totalWaitingItems: waitingItems.length,
    entries,
    markdown: lines.join('\n').slice(0, 24000),
  }
}

export function tierFeaturesRoute(
  request: IncomingMessage,
  path: string,
  agentAccess: boolean,
  deviceId: string,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const raw = yield* serviceResult(body(request, 256 * 1024))

      if (path === '/api/diagnostics/host-resources') {
        const force = Boolean(
          raw &&
          typeof raw === 'object' &&
          'force' in raw &&
          (raw as { force?: unknown }).force === true,
        )
        return { resources: s.hostResources.sample(force) }
      }

      if (path === '/api/thread-groups/list') {
        return { groups: s.threadGroups.list() }
      }
      if (path === '/api/thread-groups/create') {
        if (agentAccess)
          throw new HttpError(403, 'Manage thread groups from a paired human client.')
        const input = decode(createThreadGroupSchema, raw)
        const group = s.threadGroups.create(input)
        s.store.bumpRevision()
        return { group }
      }
      if (path === '/api/thread-groups/update') {
        if (agentAccess)
          throw new HttpError(403, 'Manage thread groups from a paired human client.')
        const input = decode(updateThreadGroupSchema, raw)
        const group = s.threadGroups.update(input)
        s.store.bumpRevision()
        return { group }
      }
      if (path === '/api/thread-groups/remove') {
        if (agentAccess)
          throw new HttpError(403, 'Manage thread groups from a paired human client.')
        const { id } = decode(idReq, raw)
        const removed = s.threadGroups.remove(id)
        if (!removed) throw new HttpError(404, 'Thread group not found.')
        s.store.bumpRevision()
        return { ok: true }
      }

      if (path === '/api/jobs/test-condition') {
        const input = decode(routineConditionTestRequestSchema, raw)
        const evaluations = input.samples.map((sample) =>
          evaluateRoutineConditionSample(input.condition, sample),
        )
        return {
          condition: input.condition,
          matchedCount: evaluations.filter((e) => e.matched).length,
          totalCount: evaluations.length,
          evaluations,
        }
      }

      if (path === '/api/jobs/draft-from-prompt') {
        if (agentAccess) throw new HttpError(403, 'Draft automations from a paired human client.')
        const input = decode(draftAutomationReq, raw)
        return { draft: draftAutomationFromPrompt(input.prompt, input) }
      }

      if (path === '/api/bots/digest/preview') {
        return { digest: buildBotDigestPreview(s) }
      }

      if (path === '/api/bots/suggestions/feedback') {
        if (agentAccess) throw new HttpError(403, 'Rate suggestions from a paired human client.')
        const input = decode(suggestionFeedbackReq, raw)
        const result = s.botSuggestions.recordFeedback(input.id, input.feedback, input.ruleText)
        s.store.bumpRevision()
        return result
      }

      if (path === '/api/bots/proactive-rules/set') {
        if (agentAccess)
          throw new HttpError(403, 'Edit proactive rules from a paired human client.')
        const input = decode(proactiveRulesReq, raw)
        const config = s.botSuggestions.setProactiveRules(input.botId, input.rules)
        s.store.bumpRevision()
        return { config }
      }

      if (path === '/api/previews/browser/takeover/list') {
        return { takeovers: s.browserTakeover.list() }
      }
      if (path === '/api/previews/browser/takeover/set') {
        if (agentAccess)
          throw new HttpError(403, 'Browser takeover is controlled by a paired human client.')
        const input = decode(browserTakeoverReq, raw)
        if (input.active) {
          const entry = s.browserTakeover.takeControl(input.resourceId, deviceId, input.reason)
          s.store.bumpRevision()
          return { active: true, takeover: entry }
        }
        s.browserTakeover.handBack(input.resourceId)
        s.store.bumpRevision()
        return { active: false }
      }

      if (path === '/api/previews/browser/history-import/list') {
        const profileId =
          raw &&
          typeof raw === 'object' &&
          'dovoProfileId' in raw &&
          typeof (raw as { dovoProfileId?: unknown }).dovoProfileId === 'string'
            ? (raw as { dovoProfileId: string }).dovoProfileId
            : undefined
        const rows = profileId
          ? (s.db
              .prepare('SELECT id, value FROM documents WHERE id = ?')
              .all(`browser-history-import:${profileId}`) as Array<{ id: string; value: string }>)
          : (s.db
              .prepare("SELECT id, value FROM documents WHERE id LIKE 'browser-history-import:%'")
              .all() as Array<{ id: string; value: string }>)
        const imports = rows
          .map((row) => {
            try {
              return JSON.parse(row.value) as Record<string, unknown>
            } catch {
              return null
            }
          })
          .filter((entry): entry is Record<string, unknown> => entry !== null)
        return { imports }
      }

      if (path === '/api/previews/browser/history-import') {
        if (agentAccess) throw new HttpError(403, 'Import browser data from a paired human client.')
        const input = decode(browserHistoryImportReq, raw)
        const profileId = input.dovoProfileId ?? 'default'
        const key = `browser-history-import:${profileId}`
        const importedAt = new Date().toISOString()
        const bookmarks = (input.bookmarks ?? []).filter((b) => /^https?:\/\//i.test(b.url))
        const history = (input.history ?? []).filter((h) => /^https?:\/\//i.test(h.url))
        const record = {
          profileId,
          sourceBrowser: input.sourceBrowser,
          bookmarkCount: bookmarks.length,
          historyCount: history.length,
          bookmarks,
          history,
          importedAt,
        }
        s.db
          .prepare(
            'INSERT INTO documents (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
          )
          .run(key, JSON.stringify(record))
        return {
          ok: true,
          profileId,
          bookmarkCount: bookmarks.length,
          historyCount: history.length,
          importedAt,
        }
      }

      if (path === '/api/connectors/messaging/local-ingest') {
        const input = decode(localMessagingIngestReq, raw)
        const bot = s.store.get().tasks.find((t) => t.id === input.botId && t.bot && !t.archivedAt)
        if (!bot) throw new HttpError(404, 'Bot not found.')
        if (input.deliveryId !== undefined) {
          if (agentAccess) throw new HttpError(403, 'Deliver messages from a paired bridge.')
          if (!input.deliveryId.trim())
            throw new HttpError(400, 'A message delivery ID is required.')
          return {
            delivery: s.localConnectors.reviewBridgeMessage(s, {
              botId: input.botId,
              connector: input.connector,
              deliveryId: input.deliveryId,
              senderId: input.externalUserId,
              senderName: input.senderName,
              text: input.text,
            }),
          }
        }
        const decision = s.externalTrust.evaluateIncomingSender({
          botId: input.botId,
          connector: input.connector,
          externalUserId: input.externalUserId,
          senderName: input.senderName,
          preview: input.text.slice(0, 240),
          isOwner: Boolean(input.isOwner),
        })
        s.store.bumpRevision()
        return { decision }
      }

      throw new HttpError(404, 'Unknown feature endpoint.')
    }),
  )
}
