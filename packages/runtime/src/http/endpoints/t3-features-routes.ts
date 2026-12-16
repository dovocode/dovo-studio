import { randomUUID } from 'node:crypto'
import { Effect, Schema } from 'effect'
import type { IncomingMessage } from 'node:http'
import {
  agentWidgetInteractionSchema,
  decode,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  prStackMemberSchema,
  prStackMergeMethodSchema,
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
