import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import type { BotAutonomyLevel, BotDismissReason } from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import {
  listInstalledLspServers,
  registerCustomLspServer,
  removeCustomLspServer,
} from '../../agent-tools/lsp-client.js'

export function botIntelRoute(request: IncomingMessage, path: string, agentAccess: boolean) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const requireHuman = () => {
        if (agentAccess) {
          throw new HttpError(403, 'Use the bot_intelligence MCP tool from an agent run.')
        }
      }
      const raw = (yield* serviceResult(body(request, 256 * 1024))) as Record<string, unknown>

      if (path === '/api/bot-intel/overview') {
        if (typeof raw.botId !== 'string' || !raw.botId.trim()) {
          throw new HttpError(400, 'Provide botId.')
        }
        const botId = raw.botId
        return {
          botId,
          signalGate: s.botIntelligence.getSignalGateStats(botId),
          tierConfig: s.botIntelligence.getTierConfig(botId),
          autonomy: s.botIntelligence.listAutonomyPolicies(botId),
          scorecard: s.botIntelligence.getScorecard(botId),
          worldState: s.botIntelligence.listWorldState(botId),
          handoffs: s.botIntelligence.listHandoffs(botId),
          quietRollup: s.botIntelligence.rollupQuietBotRuns(s, botId, false),
        }
      }
      if (path === '/api/bot-intel/tier/set') {
        requireHuman()
        if (typeof raw.botId !== 'string') throw new HttpError(400, 'Provide botId.')
        return {
          tierConfig: s.botIntelligence.setTierConfig(raw.botId, {
            ...(typeof raw.scoutAgentId === 'string'
              ? { scoutAgentId: raw.scoutAgentId || undefined }
              : {}),
            ...(typeof raw.closerAgentId === 'string'
              ? { closerAgentId: raw.closerAgentId || undefined }
              : {}),
            ...(typeof raw.escalateOnFileChanges === 'boolean'
              ? { escalateOnFileChanges: raw.escalateOnFileChanges }
              : {}),
            ...(typeof raw.escalateOnFailures === 'boolean'
              ? { escalateOnFailures: raw.escalateOnFailures }
              : {}),
          }),
        }
      }
      if (path === '/api/bot-intel/tier/escalate') {
        requireHuman()
        if (typeof raw.taskId !== 'string') throw new HttpError(400, 'Provide taskId.')
        return s.botIntelligence.escalateBotThreadToCloser(
          s,
          raw.taskId,
          typeof raw.reason === 'string' ? raw.reason : undefined,
        )
      }
      if (path === '/api/bot-intel/autonomy/set') {
        requireHuman()
        if (
          typeof raw.botId !== 'string' ||
          typeof raw.actionKind !== 'string' ||
          typeof raw.level !== 'string'
        ) {
          throw new HttpError(400, 'Provide botId, actionKind, and level.')
        }
        return {
          policy: s.botIntelligence.setAutonomyPolicy(
            raw.botId,
            raw.actionKind,
            raw.level as BotAutonomyLevel,
          ),
        }
      }
      if (path === '/api/bot-intel/feedback') {
        requireHuman()
        if (
          typeof raw.botId !== 'string' ||
          (raw.outcome !== 'accepted' && raw.outcome !== 'dismissed')
        ) {
          throw new HttpError(400, 'Provide botId and outcome ("accepted" | "dismissed").')
        }
        return s.botIntelligence.recordFeedback(raw.botId, {
          outcome: raw.outcome,
          reason: typeof raw.reason === 'string' ? (raw.reason as BotDismissReason) : undefined,
          context: typeof raw.context === 'string' ? raw.context : undefined,
          costUsd: typeof raw.costUsd === 'number' ? raw.costUsd : undefined,
        })
      }
      if (path === '/api/bot-intel/world-state/upsert') {
        requireHuman()
        if (
          typeof raw.botId !== 'string' ||
          typeof raw.key !== 'string' ||
          typeof raw.value !== 'string'
        ) {
          throw new HttpError(400, 'Provide botId, key, and value.')
        }
        return {
          entry: s.botIntelligence.upsertWorldState(raw.botId, {
            key: raw.key,
            value: raw.value,
            category:
              raw.category === 'policy' ||
              raw.category === 'world-state' ||
              raw.category === 'cursor'
                ? raw.category
                : 'world-state',
            expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : undefined,
          }),
        }
      }
      if (path === '/api/bot-intel/world-state/delete') {
        requireHuman()
        if (typeof raw.botId !== 'string' || typeof raw.key !== 'string') {
          throw new HttpError(400, 'Provide botId and key.')
        }
        return { ok: s.botIntelligence.deleteWorldState(raw.botId, raw.key) }
      }
      if (path === '/api/bot-intel/simulate-24h') {
        if (typeof raw.botId !== 'string') throw new HttpError(400, 'Provide botId.')
        return s.botIntelligence.simulateBotLast24h(s, raw.botId)
      }
      if (path === '/api/bot-intel/thread/adopt') {
        requireHuman()
        if (typeof raw.taskId !== 'string') throw new HttpError(400, 'Provide taskId.')
        return s.botIntelligence.adoptBotThread(s, raw.taskId, {
          repositoryId: typeof raw.repositoryId === 'string' ? raw.repositoryId : undefined,
          parentTaskId: typeof raw.parentTaskId === 'string' ? raw.parentTaskId : undefined,
        })
      }
      if (path === '/api/bot-intel/thread/revert-adopt') {
        requireHuman()
        if (typeof raw.taskId !== 'string') throw new HttpError(400, 'Provide taskId.')
        return s.botIntelligence.revertAdoptBotThread(s, raw.taskId)
      }
      if (path === '/api/bot-intel/thread/rollup-quiet') {
        requireHuman()
        if (typeof raw.botId !== 'string') throw new HttpError(400, 'Provide botId.')
        return s.botIntelligence.rollupQuietBotRuns(s, raw.botId, raw.archiveQuiet === true)
      }
      if (path === '/api/bot-intel/lsp/list') {
        return { servers: listInstalledLspServers() }
      }
      if (path === '/api/bot-intel/lsp/register') {
        requireHuman()
        if (
          typeof raw.id !== 'string' ||
          typeof raw.languageId !== 'string' ||
          typeof raw.command !== 'string' ||
          !Array.isArray(raw.extensions)
        ) {
          throw new HttpError(400, 'Provide id, languageId, extensions[], and command.')
        }
        registerCustomLspServer({
          id: raw.id.trim(),
          languageId: raw.languageId.trim(),
          extensions: raw.extensions
            .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
            .map((e) => (e.startsWith('.') ? e.trim() : `.${e.trim()}`)),
          candidates: [
            {
              command: raw.command.trim(),
              args: Array.isArray(raw.args)
                ? raw.args.filter((a): a is string => typeof a === 'string')
                : [],
            },
          ],
        })
        return { ok: true, servers: listInstalledLspServers() }
      }
      if (path === '/api/bot-intel/lsp/remove') {
        requireHuman()
        if (typeof raw.id !== 'string') throw new HttpError(400, 'Provide id.')
        return { ok: removeCustomLspServer(raw.id), servers: listInstalledLspServers() }
      }
      throw new HttpError(404, 'Unknown bot-intel endpoint.')
    }),
  )
}
