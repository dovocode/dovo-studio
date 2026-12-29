import { usageWrapped } from '../../storage/usage-wrapped.js'
import { Effect, Schema } from 'effect'
import {
  decode,
  builtInAgentPresets,
  mutableStruct,
  usagePriceSchema,
  usageRetentionSchema,
  usageExportCursorSchema,
  resolveTaskAgent,
  type Agent,
} from '@dovo/protocol'
import { acpPermissionProvider } from '../../agents/providers/acp/acp-permissions.js'
import type { IncomingMessage } from 'node:http'
import { RuntimeServices } from '../../runtime-services.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
import { errorMessage } from '../../errors.js'
export const usageHistory = (request: IncomingMessage, path: string) =>
  Effect.gen(function* () {
    const s = yield* RuntimeServices
    if (path === '/api/usage/storage/read') return s.store.usage.storage()
    if (path === '/api/usage/storage/write') {
      const input = decode(usageRetentionSchema, yield* serviceResult(body(request)))
      return s.store.usage.setRetention(input.days)
    }
    if (path === '/api/usage/storage/export') {
      const input = decode(
        mutableStruct({ cursor: Schema.optional(usageExportCursorSchema) }),
        yield* serviceResult(body(request)),
      )
      return s.store.usage.exportPage(input.cursor)
    }
    if (path === '/api/usage/prices/write') {
      const input = decode(
        mutableStruct({
          model: Schema.String.pipe(
            Schema.check(Schema.isMinLength(1)),
            Schema.check(Schema.isMaxLength(300)),
          ),
          price: Schema.optional(usagePriceSchema),
        }),
        yield* serviceResult(body(request)),
      )
      s.store.usagePricing.setOverride(input.model, input.price)
      return { ok: true }
    }
    const wrapped = path === '/api/usage/wrapped'
    const days = wrapped
      ? (decode(
          mutableStruct({
            days: Schema.optional(
              Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 3660 }))),
            ),
          }),
          yield* serviceResult(body(request)),
        ).days ?? 30)
      : 90
    const input = wrapped
      ? { since: new Date(Date.now() - days * 86400000).toISOString(), force: false }
      : decode(
          mutableStruct({
            force: Schema.optional(Schema.Boolean),
            since: Schema.String.pipe(
              Schema.check(
                Schema.makeFilter(
                  (value) =>
                    /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)),
                ),
              ),
            ),
          }),
          yield* serviceResult(body(request)),
        )
    const since = new Date(
      Math.max(Date.parse(input.since), Date.now() - days * 86400000),
    ).toISOString()
    const notices: string[] = []
    if (!wrapped)
      yield* serviceResult(s.store.usagePricing.refresh(input.force ?? false)).pipe(
        Effect.catch((cause) =>
          Effect.sync(() => {
            notices.push(`${errorMessage(cause)}. Showing available cached or local rates.`)
          }),
        ),
      )
    const sessions = yield* serviceResult(
      s.store.usage.ownedSessions(new Date(Date.now() - days * 86400000).toISOString()),
    )
    for (const task of s.store.get().tasks)
      if (task.sessionId) {
        const provider = task.history.latestTurn?.provider
        if (provider) sessions.add(`${provider}:${task.sessionId}`)
      }
    // Transcript scanning only needs directories. Never unlock unrelated API credentials
    // just to read local history, and never fall back to a different account on failure.
    const workspace = s.store.get()
    const configuredAgents = [
      ...workspace.agents,
      ...workspace.tasks.flatMap((task) => {
        const agent = resolveTaskAgent(task, workspace.agents)
        return agent ? [agent] : []
      }),
    ]
    const directoryVariables = new Set([
      'HOME',
      'XDG_DATA_HOME',
      'CODEX_HOME',
      'COPILOT_HOME',
      'CLAUDE_CONFIG_DIR',
      'OPENCODE_DATA_DIR',
      'GEMINI_HOME',
    ])
    const agents: Agent[] = []
    for (const agent of configuredAgents) {
      const antigravity =
        agent.provider === 'acp' &&
        acpPermissionProvider(
          { command: agent.executablePath || agent.endpoint, args: agent.args ?? [], env: {} },
          agent,
        ) === 'antigravity'
      if (!antigravity && !['codex', 'claude', 'opencode', 'copilot'].includes(agent.provider))
        continue
      if (wrapped) {
        if (!Object.keys(agent.envSecrets ?? {}).some((key) => directoryVariables.has(key)))
          agents.push(agent)
        continue
      }
      const resolved = yield* serviceResult(
        s.agents.secretReferences
          .resolve(
            s.agents.configure({
              ...agent,
              envSecrets: Object.fromEntries(
                Object.entries(agent.envSecrets ?? {}).filter(([name]) =>
                  directoryVariables.has(name),
                ),
              ),
            }),
          )
          .then(
            (agent) => {
              try {
                const launch = antigravity ? s.agents.launch(agent) : undefined
                return {
                  agent: launch
                    ? { ...agent, endpoint: launch.command, args: launch.args, env: launch.env }
                    : agent,
                }
              } catch {
                return { agent: undefined }
              }
            },
            () => ({ agent: undefined }),
          ),
      )
      if (resolved.agent) agents.push(resolved.agent)
      else
        notices.push(
          `Could not resolve transcript directories for agent ${agent.id}. Its configured history was not scanned.`,
        )
    }
    const external = yield* serviceResult(
      s.store.usageTranscripts.read(
        [
          ...agents,
          ...builtInAgentPresets().filter((agent) => agent.id === 'dovo:antigravity'),
          ...(['codex', 'claude', 'opencode', 'copilot'] as const).map((provider) => ({
            id: `usage:${provider}`,
            name: provider,
            provider,
            endpoint: '',
            model: '',
            instructions: '',
            permission: 'ask' as const,
          })),
        ],
        sessions,
        input.force ?? false,
      ),
    )
    s.store.usage.recordExternal(external.records)
    if (wrapped)
      return usageWrapped(
        (yield* serviceResult(s.store.usage.read(since))).map((r) => s.store.usagePricing.price(r)),
        workspace.tasks,
        workspace.repositories,
        days,
      )
    return {
      sourceId: s.store.usage.sourceId,
      records: (yield* serviceResult(s.store.usage.read(since))).map((record) =>
        s.store.usagePricing.price(record),
      ),
      notices: [...notices, ...external.notices],
      transcriptNoticeSources: external.transcriptNoticeSources,
      provisional: external.provisional.map(({ usage, record }) => ({
        ...usage,
        estimatedCostUsd: record && s.store.usagePricing.price(record).turn.estimatedCostUsd,
      })),
      pricingUpdatedAt: s.store.usagePricing.updatedAt,
      overrides: s.store.usagePricing.getOverrides(),
    }
  })
