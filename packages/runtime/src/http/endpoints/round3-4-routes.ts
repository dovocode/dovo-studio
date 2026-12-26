import type { IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'
import {
  automationInPlaceUpdateSchema,
  computeCursorGlideFrames,
  computeDeadAirCuts,
  decode,
  estimateDailyApiSpend,
  formatCodeModeValidationError,
  larkConnectorConfigSchema,
  planCrossPathDirectCandidates,
  proxyBridgeConfigSchema,
  shouldCountDiffLines,
  substituteHeaderCredentialPlaceholders,
  threadForkRequestSchema,
  webFetchPolicySchema,
  type CustomEventSource,
  type CustomHeadersHelperConfig,
  type DeferredToolEntry,
  type MarketplaceCatalogItem,
  type PluginCatalogEntry,
  type PromptCancelReason,
  type SkillCatalogLayout,
  type TurnMetadataToolCard,
  type WorkflowNodeExecution,
} from '@dovo/protocol'
import { HttpError, type RuntimeFailure } from '../../errors.js'
import type { Services } from '../../services.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
import { runAutomationGateScript } from '../../jobs/gate-and-workflows.js'
import { discoverLocalModelServers, runBoundedCodeModeCommand } from '../../runtime-round3-4.js'

const ROUND34_PREFIXES = [
  '/api/jobs/gate-script/',
  '/api/jobs/resume-plan',
  '/api/jobs/wait-state',
  '/api/jobs/update-in-place',
  '/api/jobs/event-sources/',
  '/api/previews/snapshot-diff',
  '/api/previews/recording-plan',
  '/api/mcp/deferred-tools/',
  '/api/mcp/gateway/substitute-header',
  '/api/questions/requester',
  '/api/questions/cancel-reason',
  '/api/codemode/run-bounded',
  '/api/codemode/format-validation-error',
  '/api/plugins/chat-search',
  '/api/plugins/request-connection',
  '/api/marketplaces/',
  '/api/terminals/replay-buffer',
  '/api/terminals/replay-append',
  '/api/tasks/fork-shared-prefix',
  '/api/tasks/diff-line-filter',
  '/api/models/local/discover',
  '/api/guardian/audit-transcript',
  '/api/tasks/turn-cards/',
  '/api/diagnostics/redacted-export',
  '/api/pair/browser-handoff',
  '/api/usage/daily-api-spend',
  '/api/network/cross-path-candidates',
  '/api/network/custom-headers-helper',
  '/api/network/proxy-bridge',
  '/api/connectors/lark/',
  '/api/policies/webfetch',
  '/api/skills/catalog-layout',
] as const

export function isRound34Route(path: string): boolean {
  return ROUND34_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix,
  )
}

export function createRound34Route(s: Services) {
  return function round34Route(
    request: IncomingMessage,
    path: string,
    agentDeviceAccess: boolean,
    _deviceId: string,
  ): Effect.Effect<unknown, RuntimeFailure> {
    return Effect.gen(function* () {
      // #1 Zero-token pre-flight gate scripts
      if (path === '/api/jobs/gate-script/run') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          automationId: string
          gateScript: string
          timeoutSeconds?: number
          cwd?: string
        }
        if (!input.automationId?.trim() || !input.gateScript?.trim()) {
          throw new HttpError(400, 'automationId and gateScript are required.')
        }
        const result = yield* serviceResult(
          runAutomationGateScript({
            automationId: input.automationId.trim(),
            gateScript: input.gateScript,
            ...(input.timeoutSeconds !== undefined ? { timeoutSeconds: input.timeoutSeconds } : {}),
            stateDir: join(tmpdir(), 'dovo-gate-states'),
            cwd: input.cwd || process.cwd(),
          }),
        )
        return { result }
      }
      if (path === '/api/jobs/gate-script/get') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { automationId: string }
        return { config: s.workflowEnhancements.getGateConfig(input.automationId) }
      }

      // #1b Tab snapshot diffing
      if (path === '/api/previews/snapshot-diff') {
        const input = (yield* serviceResult(body(request, 512 * 1024))) as {
          tabId: string
          content: string
          forceFull?: boolean
          clear?: boolean
        }
        if (input.clear) {
          s.tabSnapshotDiffs.clearTab(input.tabId)
          return { cleared: true }
        }
        return {
          snapshot: s.tabSnapshotDiffs.recordAndDiff(input.tabId, input.content, input.forceFull),
        }
      }

      // #6 Resumable workflows & derived run wait state
      if (path === '/api/jobs/resume-plan') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          runId: string
          runStatus: string
          nodes: WorkflowNodeExecution[]
        }
        return { plan: s.workflowEnhancements.planResume(input) }
      }
      if (path === '/api/jobs/wait-state') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          status: string
          pendingPermission?: { since: number; title?: string }
          pendingQuestion?: { since: number; title?: string }
          lastActivityAt: number
          now?: number
        }
        return { waiting: s.workflowEnhancements.deriveWaitState(input) ?? null }
      }

      // #9 In-place automation updates & custom event sources
      if (path === '/api/jobs/update-in-place') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to modify automations.')
        const input = decode(
          automationInPlaceUpdateSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        const overlay = s.workflowEnhancements.saveInPlaceOverlay(input)
        return { updated: true, overlay }
      }
      if (path === '/api/jobs/event-sources/list') {
        return { sources: s.workflowEnhancements.listEventSources() }
      }
      if (path === '/api/jobs/event-sources/upsert') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to edit event sources.')
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          id?: string
          name: string
          kind: CustomEventSource['kind']
          enabled?: boolean
          targetUrl?: string
          secretHeader?: string
          filterExpression?: string
          pollIntervalSeconds?: number
        }
        return { source: s.workflowEnhancements.upsertEventSource(input) }
      }
      if (path === '/api/jobs/event-sources/delete') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to delete event sources.')
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { id: string }
        return { deleted: s.workflowEnhancements.deleteEventSource(input.id) }
      }

      // #3 Cache-preserving deferred MCP tool search
      if (path === '/api/mcp/deferred-tools/register') {
        const input = (yield* serviceResult(body(request, 128 * 1024))) as {
          tools: DeferredToolEntry[]
        }
        const total = s.round34.registerDeferredTools(input.tools ?? [])
        return { total }
      }
      if (path === '/api/mcp/deferred-tools/search') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          query: string
          limit?: number
        }
        return { result: s.round34.searchDeferred(input.query ?? '', input.limit) }
      }

      // #15 MCP Gateway Bearer & Basic placeholder substitution test/eval endpoint
      if (path === '/api/mcp/gateway/substitute-header') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          authorization: string
          placeholders: Record<string, string>
        }
        return {
          result: substituteHeaderCredentialPlaceholders(
            input.authorization ?? '',
            input.placeholders ?? {},
          ),
        }
      }

      // #4 & #22 Verified elicitation requester & cancellation reasons
      if (path === '/api/questions/requester') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          questionId: string
          bind?: {
            boundExtensionName?: string
            boundMcpServerName?: string
            boundMcpServerId?: string
            isBuiltin?: boolean
            requesterSuppliedName?: string
          }
        }
        if (input.bind) {
          return { requester: s.round34.bindElicitationRequester(input.questionId, input.bind) }
        }
        return { requester: s.round34.getElicitationRequester(input.questionId) }
      }
      if (path === '/api/questions/cancel-reason') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          questionId: string
          reason?: PromptCancelReason
        }
        if (input.reason) {
          s.round34.recordPromptCancelReason(input.questionId, input.reason)
        }
        return {
          questionId: input.questionId,
          reason: s.round34.getPromptCancelReason(input.questionId) ?? null,
        }
      }

      // #8 Code Mode bounded command runner & validation error formatter
      if (path === '/api/codemode/run-bounded') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          command: string
          cwd?: string
          timeoutMs?: number
          maxOutputChars?: number
        }
        if (!input.command?.trim()) throw new HttpError(400, 'command is required.')
        const result = yield* serviceResult(
          runBoundedCodeModeCommand({
            command: input.command,
            cwd: input.cwd || process.cwd(),
            ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
            ...(input.maxOutputChars !== undefined ? { maxOutputChars: input.maxOutputChars } : {}),
          }),
        )
        return { result }
      }
      if (path === '/api/codemode/format-validation-error') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          toolName: string
          issues: string[]
          expectedShape: string
          providedArgs: unknown
        }
        return { message: formatCodeModeValidationError(input) }
      }

      // #10 In-chat plugin search & connect request
      if (path === '/api/plugins/chat-search') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          query: string
          catalog: PluginCatalogEntry[]
        }
        return { matches: s.round34.searchPlugins(input.catalog ?? [], input.query ?? '') }
      }
      if (path === '/api/plugins/request-connection') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          entry: PluginCatalogEntry
        }
        return { request: s.round34.requestPluginConnection(input.entry) }
      }

      // #11 Multi-repo extension/skill marketplaces with trust gate
      if (path === '/api/marketplaces/list') {
        return s.round34.listMarketplaceItems()
      }
      if (path === '/api/marketplaces/source/upsert') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to manage marketplaces.')
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          id?: string
          name: string
          repoUrl: string
          trusted?: boolean
          lastError?: string
          items?: MarketplaceCatalogItem[]
        }
        const source = s.round34.upsertMarketplaceSource(input)
        if (input.items) s.round34.saveMarketplaceItems(source.id, input.items)
        return { source }
      }
      if (path === '/api/marketplaces/source/remove') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to remove marketplaces.')
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { id: string }
        return { removed: s.round34.removeMarketplaceSource(input.id) }
      }
      if (path === '/api/marketplaces/install-check') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { itemId: string }
        return s.round34.assertCanInstallMarketplaceItem(input.itemId)
      }

      // #13 Detached PTY 512 KiB replay ring buffer
      if (path === '/api/terminals/replay-append') {
        const input = (yield* serviceResult(body(request, 512 * 1024))) as {
          sessionId: string
          meta?: string
          text?: string
        }
        if (input.meta !== undefined) s.round34.ptyReplay.register(input.sessionId, input.meta)
        if (input.text) s.round34.ptyReplay.append(input.sessionId, input.text)
        return { ok: true }
      }
      if (path === '/api/terminals/replay-buffer') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { sessionId: string }
        return { snapshot: s.round34.ptyReplay.getReplayBuffer(input.sessionId) }
      }

      // #17 Smooth cursor glide + dead-air clip planner
      if (path === '/api/previews/recording-plan') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          from?: { x: number; y: number }
          to?: { x: number; y: number }
          startMs?: number
          durationMs?: number
          eventTimestampsMs?: number[]
          totalDurationMs?: number
        }
        return {
          glideFrames:
            input.from && input.to
              ? computeCursorGlideFrames({
                  from: input.from,
                  to: input.to,
                  startMs: input.startMs ?? 0,
                  durationMs: input.durationMs,
                })
              : [],
          segments:
            input.eventTimestampsMs && input.totalDurationMs
              ? computeDeadAirCuts({
                  eventTimestampsMs: input.eventTimestampsMs,
                  totalDurationMs: input.totalDurationMs,
                })
              : [],
        }
      }

      // #18 Shared-prefix thread & Bot conversation forking
      if (path === '/api/tasks/fork-shared-prefix') {
        const input = decode(
          threadForkRequestSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        const source = s.store.task(input.sourceTaskId)
        let prefix = source.messages
        if (input.upToMessageId) {
          const idx = prefix.findIndex((m) => m.id === input.upToMessageId)
          if (idx >= 0) prefix = prefix.slice(0, idx + 1)
        }
        const forkId = randomUUID()
        const now = new Date().toISOString()
        const title = input.title?.trim() || `${source.title} (Fork)`
        const clonedMessages = prefix.map((m) => ({
          ...m,
          id: randomUUID(),
        }))
        const forkedTask = {
          ...source,
          id: forkId,
          title,
          status: 'draft' as const,
          createdAt: now,
          updatedAt: now,
          archived: false,
          archivedAt: undefined,
          bot: undefined,
          messages: clonedMessages,
          draft: input.systemOverride ? `[Context: ${input.systemOverride}]\n` : '',
        }
        s.store.update((workspace) => ({
          ...workspace,
          tasks: [forkedTask, ...workspace.tasks],
        }))
        return {
          fork: {
            taskId: forkId,
            sourceTaskId: source.id,
            sharedPrefixCount: clonedMessages.length,
            title,
          },
        }
      }

      // #21 Binary turn-diff line-count guard
      if (path === '/api/tasks/diff-line-filter') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          files: Array<{ path: string; binary?: boolean }>
        }
        return {
          files: (input.files ?? []).map((f) => ({
            path: f.path,
            countLines: shouldCountDiffLines(f.path, Boolean(f.binary)),
          })),
        }
      }

      // #19 First-class local model auto-discovery
      if (path === '/api/models/local/discover') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          customEndpoints?: Partial<Record<'ollama' | 'lmstudio' | 'llamacpp' | 'vllm', string>>
          timeoutMs?: number
        }
        const servers = yield* serviceResult(
          discoverLocalModelServers(input.customEndpoints, input.timeoutMs),
        )
        return { servers }
      }

      // #20 Guardian recorded-transcript policy audit & turn metadata tool cards
      if (path === '/api/guardian/audit-transcript') {
        const input = (yield* serviceResult(body(request, 128 * 1024))) as {
          calls: Array<{ id: string; toolName: string; argsSummary: string }>
        }
        return { audits: s.round34.auditTranscript(input.calls ?? []) }
      }
      if (path === '/api/tasks/turn-cards/record') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          taskId: string
          cards: TurnMetadataToolCard[]
        }
        s.round34.recordTurnToolCards(input.taskId, input.cards ?? [])
        return { ok: true }
      }
      if (path === '/api/tasks/turn-cards/get') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { taskId: string }
        return { cards: s.round34.getTurnToolCards(input.taskId) }
      }

      // #23 Redacted diagnostics bundle & browser-to-phone pairing handoff
      if (path === '/api/diagnostics/redacted-export') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          extraLines?: string[]
        }
        const events = s.activity
          .list('', '', 0, '', false, 80)
          .events.map(
            (e) =>
              `${e.time} [${e.kind}] ${e.summary}${e.payload ? ` ${String(e.payload).slice(0, 240)}` : ''}`,
          )
        return {
          bundle: s.round34.buildRedactedDiagnostics({
            runtimeVersion: process.env.npm_package_version ?? '0.0.9',
            lines: [...events, ...(input.extraLines ?? [])],
          }),
        }
      }
      if (path === '/api/pair/browser-handoff') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to generate a phone pairing code.')
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { address?: string }
        const code = s.pairing.createCode(false)
        const address =
          input.address?.trim() || `http://127.0.0.1:${request.socket.localPort ?? 8787}`
        return {
          handoff: {
            code: code.code,
            address,
            expiresAt: code.expiresAt,
            qrPayload: JSON.stringify({ address, code: code.code }),
          },
        }
      }

      // #12 Daily API-key / OpenCode spend estimate
      if (path === '/api/usage/daily-api-spend') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          dateIso?: string
          entries: Array<{
            inputTokens: number
            outputTokens: number
            usdPerMillionInput?: number
            usdPerMillionOutput?: number
          }>
        }
        return {
          summary: estimateDailyApiSpend({
            dateIso: input.dateIso ?? new Date().toISOString().slice(0, 10),
            entries: input.entries ?? [],
          }),
        }
      }

      // #5 Cross-path LAN <-> Tailscale/NetBird candidate planner
      if (path === '/api/network/cross-path-candidates') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          savedAddress: string
          advertisedAddresses: string[]
          currentlyOnRelay: boolean
          networkChanged?: boolean
        }
        return { candidates: planCrossPathDirectCandidates(input) }
      }

      // #24 Custom request headers helper
      if (path === '/api/network/custom-headers-helper') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Custom headers helper runs only for authorized sessions.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as CustomHeadersHelperConfig
        const headers = yield* serviceResult(s.round34.headersHelper.resolve(input))
        return { headers }
      }

      // #25 WebSocket HTTPS_PROXY & stdio/TCP bridge config
      if (path === '/api/network/proxy-bridge') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          config?: unknown
        }
        if (input.config !== undefined) {
          if (agentDeviceAccess)
            throw new HttpError(403, 'Human approval is required to change proxy bridge config.')
          const valid = decode(proxyBridgeConfigSchema, input.config)
          return { config: s.round34.saveProxyBridgeConfig(valid) }
        }
        return { config: s.round34.getProxyBridgeConfig() }
      }

      // #27 Feishu / Lark connector
      if (path === '/api/connectors/lark/config') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { config?: unknown }
        if (input.config !== undefined) {
          if (agentDeviceAccess)
            throw new HttpError(403, 'Human approval is required to edit Lark connector config.')
          const valid = decode(larkConnectorConfigSchema, input.config)
          return { config: s.round34.saveLarkConnector(valid) }
        }
        return { config: s.round34.getLarkConnector() }
      }
      if (path === '/api/connectors/lark/outbox') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          action?: unknown
          chatId?: unknown
          text?: unknown
        }
        if (input.action === 'enqueue') {
          if (typeof input.chatId !== 'string' || typeof input.text !== 'string')
            throw new HttpError(400, 'Provide a chatId and text to queue a Lark reply.')
          return { entry: s.round34.enqueueLarkReply(input.chatId, input.text) }
        }
        if (input.action === 'deliver') {
          return yield* serviceResult(s.round34.deliverLarkOutbox())
        }
        // Draining removes every queued reply, so it is never a fallback.
        if (input.action === 'drain') return { drained: s.round34.drainLarkOutbox() }
        throw new HttpError(400, 'Choose the enqueue, deliver or drain action.')
      }

      // #28 WebFetch allow-list skip-ask policy & per-model skill catalog layout
      if (path === '/api/policies/webfetch') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          policy?: unknown
          testUrl?: string
        }
        if (input.policy !== undefined) {
          if (agentDeviceAccess)
            throw new HttpError(403, 'Human approval is required to change WebFetch policy.')
          const valid = decode(webFetchPolicySchema, input.policy)
          s.round34.saveWebFetchPolicy(valid)
        }
        const policy = s.round34.getWebFetchPolicy()
        return {
          policy,
          ...(input.testUrl ? { skipAsk: s.round34.checkWebFetchSkip(input.testUrl) } : {}),
        }
      }
      if (path === '/api/skills/catalog-layout') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          modelKey?: string
          layout?: SkillCatalogLayout
        }
        if (input.modelKey && input.layout) {
          return { layouts: s.round34.setSkillCatalogLayout(input.modelKey, input.layout) }
        }
        return { layouts: s.round34.getSkillCatalogLayouts() }
      }

      throw new HttpError(404, `Unknown Round 3-4 endpoint: ${path}`)
    })
  }
}
