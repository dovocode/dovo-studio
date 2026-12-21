import { randomUUID } from 'node:crypto'
import { Effect, Schema } from 'effect'
import type { IncomingMessage } from 'node:http'
import {
  agentWidgetInteractionSchema,
  decode,
  maxValue,
  MDX_SIGNAL_MAX_BYTES,
  mdxSignalActionHandlerSchema,
  mdxSignalDispatchRequestSchema,
  mdxSignalKeySchema,
  minValue,
  mutableArray,
  mutableStruct,
  prStackMemberSchema,
  prStackMergeMethodSchema,
  resolveMdxSignalPointer,
  upsertAgentWidgetRequestSchema,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { HttpError, type RuntimeFailure } from '../../errors.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
import { executePrStackMerge } from '../../scm/forges/pr-stack-merge.js'

const T3_FEATURE_PATHS = [
  '/api/terminals/browser-open',
  '/api/terminals/browser-open/ack',
  '/api/widgets/list',
  '/api/widgets/upsert',
  '/api/widgets/delete',
  '/api/widgets/interact',
  '/api/mdx-signals/list',
  '/api/mdx-signals/set',
  '/api/mdx-signals/patch',
  '/api/mdx-signals/delete',
  '/api/mdx-signals/bind-mcp-event',
  '/api/mdx-signals/unbind-mcp-event',
  '/api/mdx-signals/read-events',
  '/api/mdx-signals/dispatch',
  '/api/scm/pulls/merge-stack',
  '/api/mcp/oauth/refresh-status',
  '/api/tasks/background-compaction/status',
] as const

export function isT3FeatureRoute(path: string): boolean {
  return (T3_FEATURE_PATHS as readonly string[]).includes(path)
}

const terminalBrowserOpenReq = mutableStruct({
  terminalId: maxValue(minValue(Schema.String, 1), 200),
  taskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  url: maxValue(minValue(Schema.String, 1), 4096),
})

const terminalBrowserOpenAckReq = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
})

const deleteWidgetReq = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
})

const mdxSignalTaskReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
})

const mdxSignalSetReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: mdxSignalKeySchema,
  value: Schema.optional(Schema.Unknown),
  mdx: Schema.optional(maxValue(Schema.String, MDX_SIGNAL_MAX_BYTES)),
  actions: Schema.optional(Schema.Record(Schema.String, mdxSignalActionHandlerSchema)),
  expectedRevision: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  source: Schema.optional(maxValue(Schema.String, 160)),
})

const mdxSignalPatchReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: mdxSignalKeySchema,
  patch: Schema.Record(Schema.String, Schema.Unknown),
  mdx: Schema.optional(maxValue(Schema.String, MDX_SIGNAL_MAX_BYTES)),
  actions: Schema.optional(Schema.Record(Schema.String, mdxSignalActionHandlerSchema)),
  expectedRevision: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  source: Schema.optional(maxValue(Schema.String, 160)),
})

const mdxSignalDeleteReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: mdxSignalKeySchema,
})

const mdxSignalBindReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  subscriptionId: maxValue(minValue(Schema.String, 1), 128),
  signalKey: mdxSignalKeySchema,
  pointer: Schema.optional(maxValue(Schema.String, 512)),
  mdxPointer: Schema.optional(maxValue(Schema.String, 512)),
  merge: Schema.optional(Schema.Boolean),
})

const mdxSignalUnbindReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  subscriptionId: maxValue(minValue(Schema.String, 1), 128),
  signalKey: Schema.optional(mdxSignalKeySchema),
})

const mdxSignalReadEventsReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  key: Schema.optional(mdxSignalKeySchema),
  afterSeq: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
})

const mergeStackReq = mutableStruct({
  cwd: maxValue(minValue(Schema.String, 1), 1024),
  targetNumber: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  defaultBranch: maxValue(minValue(Schema.String, 1), 256),
  method: Schema.optional(prStackMergeMethodSchema),
  deleteBranches: Schema.optional(Schema.Boolean),
  members: maxValue(mutableArray(prStackMemberSchema), 40),
})

const oauthRefreshStatusReq = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 200),
  url: maxValue(minValue(Schema.String, 1), 2048),
})

const compactionStatusReq = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
})

export function createT3FeaturesRoute(s: Services) {
  return (
    request: IncomingMessage,
    path: string,
    agentDeviceAccess: boolean,
    _deviceId: string,
  ): Effect.Effect<unknown, RuntimeFailure> =>
    Effect.gen(function* () {
      const raw = yield* serviceResult(body(request))

      if (path === '/api/terminals/browser-open') {
        const input = decode(terminalBrowserOpenReq, raw)
        const session = s.terminals.list().find((t) => t.id === input.terminalId)
        const taskId = input.taskId ?? session?.taskId ?? 'studio:terminals'
        const routed = s.terminalBrowserOpen.record({
          terminalId: input.terminalId,
          taskId,
          rawUrl: input.url,
          hasBrowserWorkspace: true,
        })
        if (routed.route === 'reject') {
          throw new HttpError(400, `Blocked terminal URL (${routed.reason ?? 'invalid'}).`)
        }
        return routed
      }

      if (path === '/api/terminals/browser-open/ack') {
        const input = decode(terminalBrowserOpenAckReq, raw)
        return { acknowledged: s.terminalBrowserOpen.acknowledge(input.id) }
      }

      if (path === '/api/widgets/list') {
        return { widgets: s.agentWidgets.list() }
      }

      if (path === '/api/widgets/upsert') {
        const input = decode(upsertAgentWidgetRequestSchema, raw)
        const widget = s.agentWidgets.upsert(input, s.runtimeId)
        s.store.bumpRevision()
        return { widget }
      }

      if (path === '/api/widgets/delete') {
        const input = decode(deleteWidgetReq, raw)
        const removed = s.agentWidgets.remove(input.id)
        if (removed) s.store.bumpRevision()
        return { removed }
      }

      if (path === '/api/widgets/interact') {
        const interaction = decode(agentWidgetInteractionSchema, raw)
        const workspace = s.store.get()
        const result = s.agentWidgets.interact({
          interaction,
          authenticated: true,
          threadExists: (taskId) => workspace.tasks.some((t) => t.id === taskId && !t.archivedAt),
          automationExists: (flowId) => workspace.automations.some((flow) => flow.id === flowId),
        })
        if (!result.outcome.allowed) {
          throw new HttpError(403, `Widget action rejected: ${result.outcome.reason}.`)
        }
        if (result.outcome.effect === 'mutate-widget') {
          s.store.bumpRevision()
          return { outcome: result.outcome, widget: result.widget }
        }
        const element = result.widget.elements.find((el) => el.id === interaction.elementId)
        if (element?.kind === 'button') {
          const buttonAction = element.action
          if (buttonAction.kind === 'send-prompt') {
            if (agentDeviceAccess) {
              throw new HttpError(403, 'Widget prompt dispatch requires a paired device.')
            }
            yield* serviceResult(
              s.tasks.send(buttonAction.taskId, randomUUID(), buttonAction.prompt),
            )
          } else if (buttonAction.kind === 'run-automation') {
            if (agentDeviceAccess) {
              throw new HttpError(403, 'Widget automation dispatch requires a paired device.')
            }
            yield* serviceResult(Promise.resolve(s.jobs.start(buttonAction.flowId)))
          }
        }
        return { outcome: result.outcome, widget: result.widget }
      }

      if (path === '/api/mdx-signals/list') {
        const input = decode(mdxSignalTaskReq, raw)
        return {
          signals: s.mdxSignals.list(input.taskId),
          bindings: s.mdxSignals.listBindings(input.taskId),
        }
      }

      if (path === '/api/mdx-signals/set') {
        const input = decode(mdxSignalSetReq, raw)
        const signal = s.mdxSignals.set({
          ...input,
          source: input.source ?? (agentDeviceAccess ? 'agent' : 'ui'),
        })
        return { signal }
      }

      if (path === '/api/mdx-signals/patch') {
        const input = decode(mdxSignalPatchReq, raw)
        const signal = s.mdxSignals.patch({
          ...input,
          source: input.source ?? (agentDeviceAccess ? 'agent' : 'ui'),
        })
        return { signal }
      }

      if (path === '/api/mdx-signals/delete') {
        const input = decode(mdxSignalDeleteReq, raw)
        const removed = s.mdxSignals.remove(input.taskId, input.key)
        return { removed }
      }

      if (path === '/api/mdx-signals/bind-mcp-event') {
        const input = decode(mdxSignalBindReq, raw)
        const binding = s.mdxSignals.bindSubscription(input)
        return { binding }
      }

      if (path === '/api/mdx-signals/unbind-mcp-event') {
        const input = decode(mdxSignalUnbindReq, raw)
        const removed = s.mdxSignals.unbindSubscription(
          input.taskId,
          input.subscriptionId,
          input.signalKey,
        )
        return { removed }
      }

      if (path === '/api/mdx-signals/read-events') {
        const input = decode(mdxSignalReadEventsReq, raw)
        const events = s.mdxSignals.readEvents(input.taskId, {
          key: input.key,
          afterSeq: input.afterSeq,
        })
        return { events }
      }

      if (path === '/api/mdx-signals/dispatch') {
        const input = decode(mdxSignalDispatchRequestSchema, raw)
        const signal = s.mdxSignals.get(input.taskId, input.key)
        if (!signal) {
          throw new HttpError(404, `Signal "${input.key}" was not found.`)
        }
        const handler = signal.actions?.[input.event]
        if (!handler) {
          throw new HttpError(
            403,
            `Action "${input.event}" is not registered on signal "${input.key}".`,
          )
        }
        const requiresConfirm =
          handler.confirm ?? (handler.kind === 'mcp-tool' || handler.kind === 'send-prompt')
        if (requiresConfirm && !input.confirmed) {
          const summary =
            handler.kind === 'mcp-tool'
              ? `Run MCP tool ${handler.server}.${handler.tool}`
              : handler.kind === 'send-prompt'
                ? `Send prompt to thread: "${handler.prompt.slice(0, 100)}"`
                : handler.kind === 'update-signal'
                  ? `Update signal ${handler.targetKey ?? input.key}`
                  : `Emit event ${handler.name ?? input.event}`
          return {
            ok: false,
            requiresConfirmation: true,
            handlerKind: handler.kind,
            summary,
          }
        }
        if (handler.kind === 'update-signal') {
          const targetKey = handler.targetKey ?? input.key
          const updated = handler.patch
            ? s.mdxSignals.patch({
                taskId: input.taskId,
                key: targetKey,
                patch: handler.patch,
                ...(handler.mdx !== undefined ? { mdx: handler.mdx } : {}),
                source: 'ui-action',
              })
            : s.mdxSignals.set({
                taskId: input.taskId,
                key: targetKey,
                value: signal.value,
                mdx: handler.mdx ?? signal.mdx,
                source: 'ui-action',
              })
          return { ok: true, handlerKind: handler.kind, signal: updated }
        }
        if (handler.kind === 'emit-event') {
          const recorded = s.mdxSignals.recordEvent(
            input.taskId,
            input.key,
            handler.name ?? input.event,
            input.payload,
          )
          return { ok: true, handlerKind: handler.kind, eventId: recorded.id }
        }
        if (agentDeviceAccess) {
          throw new HttpError(403, 'Dispatching this signal action requires a paired device.')
        }
        if (handler.kind === 'send-prompt') {
          const taskExists = s.store.get().tasks.some((t) => t.id === input.taskId && !t.archivedAt)
          if (!taskExists) throw new HttpError(404, 'Thread is no longer active.')
          yield* serviceResult(s.tasks.send(input.taskId, randomUUID(), handler.prompt))
          return { ok: true, handlerKind: handler.kind }
        }
        // handler.kind === 'mcp-tool'
        const mergedArgs: Record<string, unknown> = {
          ...(handler.arguments ?? {}),
          ...(input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
            ? (input.payload as Record<string, unknown>)
            : {}),
        }
        const toolResult = yield* serviceResult(
          s.mcpApps.callSignalTool(input.taskId, handler.server, handler.tool, mergedArgs, () => {
            const task = s.store.taskSummary(input.taskId)
            if (task.archived || task.archivedAt) {
              throw new HttpError(409, 'Thread was archived.')
            }
          }),
        )
        let updatedSignal = signal
        if (handler.resultSignal) {
          const nextValue = handler.resultPointer
            ? resolveMdxSignalPointer(toolResult, handler.resultPointer)
            : toolResult
          const rawMdx = handler.resultMdxPointer
            ? resolveMdxSignalPointer(toolResult, handler.resultMdxPointer)
            : undefined
          updatedSignal = s.mdxSignals.set({
            taskId: input.taskId,
            key: handler.resultSignal,
            value: nextValue,
            ...(typeof rawMdx === 'string' && rawMdx.trim() ? { mdx: rawMdx } : {}),
            source: `mcp:${handler.server}`,
          })
        }
        return {
          ok: true,
          handlerKind: handler.kind,
          result: toolResult,
          ...(handler.resultSignal ? { signal: updatedSignal } : {}),
        }
      }

      if (path === '/api/scm/pulls/merge-stack') {
        const input = decode(mergeStackReq, raw)
        const result = yield* serviceResult(
          executePrStackMerge({
            members: input.members,
            targetNumber: input.targetNumber,
            defaultBranch: input.defaultBranch,
            method: input.method,
            deleteBranches: input.deleteBranches,
            executor: {
              mergePull: async (number, method) => {
                const detail = await s.pulls.detail(input.cwd, number)
                const headSha = detail.pull.headSha ?? ''
                await s.pulls.act(input.cwd, {
                  number,
                  headSha,
                  action: 'merge',
                  method,
                })
              },
              retargetPullBase: async (number, newBaseBranch) => {
                await s.git
                  .command(input.cwd, ['gh', 'pr', 'edit', String(number), '--base', newBaseBranch])
                  .catch(() => undefined)
              },
            },
          }),
        )
        return result
      }

      if (path === '/api/mcp/oauth/refresh-status') {
        const input = decode(oauthRefreshStatusReq, raw)
        return { status: s.mcpApps.oauth.refreshStatus(input) }
      }

      if (path === '/api/tasks/background-compaction/status') {
        const input = decode(compactionStatusReq, raw)
        return { state: s.backgroundCompaction.getState(input.taskId) }
      }

      throw new HttpError(404, 'Unknown feature endpoint.')
    })
}
