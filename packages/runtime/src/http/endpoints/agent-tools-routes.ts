import type { IncomingMessage } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { Effect, Schema } from 'effect'
import {
  agentWidgetsToolInputSchema,
  mdxSignalsToolInputSchema,
  decode,
  prStackMergeToolInputSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { isUnrestrictedCommandGrant } from '../../auth/agent-operation-policies.js'
import {
  executeRuntimePrStackMerge,
  prepareRuntimePrStackMerge,
} from '../../scm/forges/pr-stack-merge.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { runBotMcpTool } from '../../agent-tools/bot-mcp.js'
import { runBotItemTool } from '../../agent-tools/bot-items.js'
import type { RunPolicy } from '../../auth/run-credentials.js'
import { runDirectorTool } from '../../agent-tools/directors.js'
import { runTaskCheckpointTool } from '../../agent-tools/task-checkpoint.js'
import { runBotSuggestTool } from '../../agent-tools/bot-suggest.js'
import {
  runCheckpointRewindTool,
  runDiffHunksTool,
  runLivePreviewTool,
  runModelRaceTool,
  runRecallContextTool,
  runSecondModelReviewTool,
} from '../../agent-tools/workflow-tools.js'
import { runThreadWaitBarrierTool } from '../../agents/tasks/thread-barriers.js'
import { runThreadGroupingTool } from '../../agents/tasks/thread-grouping.js'
import { runSettleThreadTool } from '../../agents/tasks/settle-thread.js'
import { runOverviewSectionsTool } from '../../agents/tasks/overview-sections.js'
import {
  runAnalyzeBlastRadiusTool,
  runCheckFileCollisionsTool,
  runDailyDigestTool,
  runEnvDoctorTool,
  runExportSessionBriefTool,
  runLinkedPrPlanTool,
  runProposeProjectRuleTool,
  runVisualDiffTool,
} from '../../agent-tools/intelligence-tools.js'
import {
  resolveToolCheckoutDir,
  runCodeIntelTool,
  runSemanticSearchTool,
  runVerifyRunTool,
} from '../../agent-tools/code-intel-tools.js'
import {
  runCodeReviewTool,
  runContextControlTool,
  runDevServersTool,
  runDocExtractTool,
  runForgeWorkTool,
  runGitContextTool,
  runGuardrailsBenchTool,
  runTerminalQueryTool,
  runUsageTelemetryTool,
  runWorkspaceIntelTool,
  runWorktreeOpsTool,
} from '../../agent-tools/mcp-efficiency-tools.js'
import {
  runBotAskTool,
  runDesktopCuaTool,
  runOperationTool,
  runPrepareProposalTool,
  runRoomTool,
  runUiFlowTool,
  runWatchTool,
  runWorkspaceBundleTool,
} from '../../agent-tools/agent-primitives.js'

import { domainTools } from '../../agent-tools/domain-tools.js'
import { dispatchDomainTool } from './domain-tool-routes.js'
const AGENT_TOOLS_ROUTE_PATHS = new Set([
  ...domainTools.map((tool) => tool.endpoint),
  '/api/agent/bot-mcp',
  '/api/agent/bot-item',
  '/api/agent/director',
  '/api/agent/task-checkpoint',
  '/api/agent/bot-suggest',
  '/api/agent/model-race',
  '/api/agent/thread-wait-barrier',
  '/api/agent/thread-grouping',
  '/api/agent/settle-thread',
  '/api/agent/overview-sections',
  '/api/agent/widgets',
  '/api/agent/mdx-signals',
  '/api/agent/pr-stack-merge',
  '/api/agent/diff-hunks',
  '/api/agent/second-model-review',
  '/api/agent/recall-context',
  '/api/agent/checkpoint-rewind',
  '/api/agent/live-preview',
  '/api/agent/check-file-collisions',
  '/api/agent/analyze-blast-radius',
  '/api/agent/daily-digest',
  '/api/agent/export-session-brief',
  '/api/agent/linked-pr-plan',
  '/api/agent/propose-project-rule',
  '/api/agent/env-doctor',
  '/api/agent/visual-diff',
  '/api/agent/code-intel',
  '/api/agent/verify-run',
  '/api/agent/git-context',
  '/api/agent/terminal-query',
  '/api/agent/context-control',
  '/api/agent/forge-work',
  '/api/agent/code-review',
  '/api/agent/doc-extract',
  '/api/agent/dev-servers',
  '/api/agent/worktree-ops',
  '/api/agent/usage-telemetry',
  '/api/agent/semantic-search',
  '/api/agent/guardrails-bench',
  '/api/agent/workspace-intel',
  '/api/agent/studio-leapfrog',
  '/api/agent/bot-intelligence',
  '/api/agent/operation',
  '/api/agent/workspace-bundle',
  '/api/agent/watch',
  '/api/agent/ui-flow',
  '/api/agent/room',
  '/api/agent/bot-ask',
  '/api/agent/desktop-cua',
  '/api/agent/prepare-proposal',
])

export function isAgentToolsRoute(method: string | undefined, path: string): boolean {
  return method === 'POST' && AGENT_TOOLS_ROUTE_PATHS.has(path)
}

export function agentToolsRoute(
  request: IncomingMessage,
  path: string,
  run: (RunPolicy & { signal?: AbortSignal }) | undefined,
  authorize?: () => void,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const domainTool = domainTools.find((tool) => tool.endpoint === path)
      if (domainTool) {
        if (!run) throw new HttpError(403, 'Active agent run required')
        return yield* serviceResult(
          dispatchDomainTool(s, domainTool, yield* serviceResult(body(request, 128 * 1024)), {
            run,
          }),
        )
      }
      if (path === '/api/agent/bot-mcp') {
        if (!run) throw new HttpError(403, 'Bot MCP updates require an active agent run.')
        return runBotMcpTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 64 * 1024)),
          Boolean(run.readOnly),
        )
      }
      if (path === '/api/agent/bot-item') {
        if (!run) throw new HttpError(403, 'Bot item actions require an active agent run.')
        const payload = yield* serviceResult(body(request, 64 * 1024))
        return runBotItemTool(s, run.taskId, payload, Boolean(run.readOnly))
      }
      if (path === '/api/agent/director') {
        if (!run) throw new HttpError(403, 'Active Director run required.')
        return yield* serviceResult(
          runDirectorTool(s, run, yield* serviceResult(body(request, 512 * 1024))),
        )
      }
      if (path === '/api/agent/task-checkpoint') {
        if (!run) throw new HttpError(403, 'Task checkpoints require an active agent run.')
        return runTaskCheckpointTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024)))
      }
      if (path === '/api/agent/bot-suggest') {
        if (!run) throw new HttpError(403, 'Bot suggestions require an active agent run.')
        return runBotSuggestTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024)))
      }
      if (path === '/api/agent/model-race') {
        if (!run) throw new HttpError(403, 'Model races require an active agent run.')
        return yield* serviceResult(
          runModelRaceTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/thread-wait-barrier') {
        if (!run) throw new HttpError(403, 'Thread wait barriers require an active agent run.')
        return yield* serviceResult(
          runThreadWaitBarrierTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/thread-grouping') {
        if (!run) throw new HttpError(403, 'Thread grouping requires an active agent run.')
        return runThreadGroupingTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 64 * 1024)),
          Boolean(run.readOnly),
        )
      }
      if (path === '/api/agent/settle-thread') {
        if (!run) throw new HttpError(403, 'Settling threads requires an active agent run.')
        return yield* serviceResult(
          runSettleThreadTool(
            s,
            run,
            yield* serviceResult(body(request, 32 * 1024)),
            authorize ?? (() => {}),
          ),
        )
      }
      if (path === '/api/agent/overview-sections') {
        if (!run) throw new HttpError(403, 'Overview sections require an active agent run.')
        return runOverviewSectionsTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 64 * 1024)),
          Boolean(run.readOnly),
        )
      }
      if (path === '/api/agent/widgets') {
        if (!run) throw new HttpError(403, 'Agent widgets require an active agent run.')
        const payload = yield* serviceResult(body(request, 64 * 1024))
        const wrapper = decode(
          Schema.Struct({
            taskId: Schema.String,
            parentRunId: Schema.optional(Schema.String),
            command: agentWidgetsToolInputSchema,
          }),
          payload,
        )
        const command = wrapper.command
        if (command.action === 'list') {
          return { widgets: s.agentWidgets.list().filter((w) => w.taskId === run.taskId) }
        }
        if (run.readOnly) {
          throw new HttpError(
            403,
            '[READ_ONLY] Widget mutations are disabled in read-only sessions.',
          )
        }
        if (command.action === 'delete') {
          if (!command.id) throw new HttpError(400, 'id is required for action="delete".')
          const existing = s.agentWidgets.list().find((w) => w.id === command.id)
          if (existing && existing.taskId !== run.taskId) {
            throw new HttpError(
              403,
              '[OUTSIDE_THREAD] Cannot delete a widget owned by another thread.',
            )
          }
          const removed = s.agentWidgets.remove(command.id)
          if (removed) s.store.bumpRevision()
          return { removed }
        }
        if (command.id) {
          const existing = s.agentWidgets.list().find((w) => w.id === command.id)
          if (existing && existing.taskId !== run.taskId) {
            throw new HttpError(
              403,
              '[OUTSIDE_THREAD] Cannot update a widget owned by another thread.',
            )
          }
        }
        const widget = s.agentWidgets.upsert(
          {
            id: command.id ?? randomUUID(),
            title: command.title ?? 'Widget',
            ...(command.subtitle !== undefined ? { subtitle: command.subtitle } : {}),
            taskId: run.taskId,
            ...(command.accentColor !== undefined ? { accentColor: command.accentColor } : {}),
            ...(command.pinnedToHome !== undefined ? { pinnedToHome: command.pinnedToHome } : {}),
            elements: command.elements ?? [],
          },
          s.runtimeId,
        )
        s.store.bumpRevision()
        return { widget }
      }
      if (path === '/api/agent/mdx-signals') {
        if (!run) throw new HttpError(403, 'MDX signals require an active agent run.')
        const payload = yield* serviceResult(body(request, 128 * 1024))
        const wrapper = decode(
          Schema.Struct({
            taskId: Schema.String,
            parentRunId: Schema.optional(Schema.String),
            command: mdxSignalsToolInputSchema,
          }),
          payload,
        )
        const command = wrapper.command
        if (command.action === 'list') {
          return {
            signals: s.mdxSignals.list(run.taskId),
            bindings: s.mdxSignals.listBindings(run.taskId),
          }
        }
        if (command.action === 'get') {
          if (!command.key) throw new HttpError(400, 'key is required for action="get".')
          return { signal: s.mdxSignals.get(run.taskId, command.key) ?? null }
        }
        if (command.action === 'read_events') {
          return {
            events: s.mdxSignals.readEvents(run.taskId, {
              key: command.key,
              afterSeq: command.afterSeq,
            }),
          }
        }
        if (run.readOnly) {
          throw new HttpError(
            403,
            '[READ_ONLY] MDX signal mutations are disabled in read-only sessions.',
          )
        }
        if (command.action === 'delete') {
          if (!command.key) throw new HttpError(400, 'key is required for action="delete".')
          return { removed: s.mdxSignals.remove(run.taskId, command.key) }
        }
        if (command.action === 'set') {
          if (!command.key) throw new HttpError(400, 'key is required for action="set".')
          const signal = s.mdxSignals.set({
            taskId: run.taskId,
            key: command.key,
            value: command.value,
            mdx: command.mdx,
            actions: command.actions,
            expectedRevision: command.expectedRevision,
            source: 'agent',
          })
          return { signal }
        }
        if (command.action === 'patch') {
          if (!command.key || !command.patch) {
            throw new HttpError(400, 'key and patch are required for action="patch".')
          }
          const signal = s.mdxSignals.patch({
            taskId: run.taskId,
            key: command.key,
            patch: command.patch,
            mdx: command.mdx,
            actions: command.actions,
            expectedRevision: command.expectedRevision,
            source: 'agent',
          })
          return { signal }
        }
        if (command.action === 'bind_mcp_event') {
          if (!command.subscriptionId || !command.key) {
            throw new HttpError(
              400,
              'subscriptionId and key are required for action="bind_mcp_event".',
            )
          }
          const binding = s.mdxSignals.bindSubscription({
            taskId: run.taskId,
            subscriptionId: command.subscriptionId,
            signalKey: command.key,
            pointer: command.pointer,
            mdxPointer: command.mdxPointer,
            merge: command.merge,
          })
          return { binding }
        }
        if (command.action === 'unbind_mcp_event') {
          if (!command.subscriptionId) {
            throw new HttpError(400, 'subscriptionId is required for action="unbind_mcp_event".')
          }
          const removed = s.mdxSignals.unbindSubscription(
            run.taskId,
            command.subscriptionId,
            command.key,
          )
          return { removed }
        }
        throw new HttpError(400, 'Unsupported mdx_signals action.')
      }
      if (path === '/api/agent/pr-stack-merge') {
        if (!run) throw new HttpError(403, 'PR stack merge requires an active agent run.')
        if (run.readOnly) {
          throw new HttpError(403, '[READ_ONLY] PR stack merge cannot run in a read-only session.')
        }
        const payload = yield* serviceResult(body(request, 64 * 1024))
        const wrapper = decode(
          Schema.Struct({
            taskId: Schema.String,
            parentRunId: Schema.optional(Schema.String),
            command: prStackMergeToolInputSchema,
          }),
          payload,
        )
        const command = wrapper.command
        const task = s.store.get().tasks.find((item) => item.id === run.taskId)
        const repo = task?.repositoryId
          ? s.store.get().repositories.find((item) => item.id === task.repositoryId)
          : undefined
        const taskDir = yield* serviceResult(
          resolveToolCheckoutDir(s, run.taskId).catch(() => undefined),
        )
        const allowedDirs = new Set<string>(
          [
            taskDir,
            repo?.path,
            run.codeDirectories?.cwd,
            ...(run.codeDirectories?.linked
              .filter((entry) => entry.access === 'edit')
              .map((entry) => entry.path) ?? []),
          ]
            .filter(
              (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0,
            )
            .map((entry) => resolve(entry)),
        )
        const requestedCwd = resolve(command.cwd)
        if (!allowedDirs.has(requestedCwd)) {
          throw new HttpError(
            403,
            '[OUTSIDE_SCOPE] pr_stack_merge cwd must match an authorized writable checkout for this thread.',
          )
        }
        const prepared = yield* serviceResult(
          prepareRuntimePrStackMerge(s, requestedCwd, {
            members: command.members,
            targetNumber: command.targetNumber,
            defaultBranch: command.defaultBranch,
            method: command.method,
            deleteBranches: command.deleteBranches,
          }),
        )
        if (!prepared.ok) return prepared.result
        const stackSummary = prepared.steps
          .map(
            (step) =>
              `#${step.number} (${step.headBranch} -> ${step.baseBranch} @ ${step.headSha.slice(0, 12)})`,
          )
          .join('\n')
        const journalOp = s.operationJournal.prepare({
          actionKey: 'pr_stack_merge.execute',
          taskId: run.taskId,
          kind: 'pr_stack_merge',
          title: `Merge PR stack up to #${command.targetNumber} (${prepared.method})`,
          target: { cwd: requestedCwd, targetNumber: command.targetNumber },
          input: {
            members: command.members,
            method: prepared.method,
            deleteBranches: prepared.deleteBranches,
            verifiedHeadShas: prepared.verifiedHeadShas,
          },
          digest: `sha256:${prepared.digest}`,
          requiresDecision: true,
        })
        const decision = yield* serviceResult(
          s.approvals.request(
            run.taskId,
            `Merge PR stack up to #${command.targetNumber} (${prepared.method})`,
            [
              `Checkout: ${requestedCwd}`,
              `Method: ${prepared.method}`,
              `Delete merged branches: ${prepared.deleteBranches ? 'yes' : 'no'}`,
              `Verified digest: ${prepared.digest.slice(0, 16)}`,
              `Operation: ${journalOp.id}`,
              stackSummary,
            ].join('\n'),
            run.signal ?? new AbortController().signal,
            'command',
          ),
        )
        if (decision === 'deny') {
          s.operationJournal.cancel(journalOp.id, { note: 'Human approval declined' })
          throw new HttpError(
            403,
            '[APPROVAL_REQUIRED] Human approval was declined for pr_stack_merge.',
          )
        }
        s.operationJournal.approve(journalOp.id, {
          deviceId: 'approval-gate',
          expectedDigest: journalOp.digest,
        })
        const { output } = yield* serviceResult(
          s.operationJournal.runDispatched(journalOp.id, {
            expectedDigest: journalOp.digest,
            executor: () =>
              executeRuntimePrStackMerge(s, requestedCwd, {
                members: command.members,
                targetNumber: command.targetNumber,
                defaultBranch: command.defaultBranch,
                method: command.method,
                deleteBranches: command.deleteBranches,
                expectedHeadShas: prepared.verifiedHeadShas,
              }),
          }),
        )
        return output
      }
      if (path === '/api/agent/diff-hunks') {
        if (!run) throw new HttpError(403, 'Diff hunk tools require an active agent run.')
        return yield* serviceResult(
          runDiffHunksTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/second-model-review') {
        if (!run) throw new HttpError(403, 'Second-model reviews require an active agent run.')
        return yield* serviceResult(
          runSecondModelReviewTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/recall-context') {
        if (!run) throw new HttpError(403, 'Context recall requires an active agent run.')
        return runRecallContextTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      if (path === '/api/agent/checkpoint-rewind') {
        if (!run) throw new HttpError(403, 'Checkpoint rewind requires an active agent run.')
        return yield* serviceResult(
          runCheckpointRewindTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/live-preview') {
        if (!run) throw new HttpError(403, 'Live preview discovery requires an active agent run.')
        const host = request.headers.host
        const origin = host ? `http://${host}` : undefined
        return yield* serviceResult(
          runLivePreviewTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024)), origin),
        )
      }
      if (path === '/api/agent/check-file-collisions') {
        if (!run) throw new HttpError(403, 'File collision checks require an active agent run.')
        return runCheckFileCollisionsTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 16 * 1024)),
        )
      }
      if (path === '/api/agent/analyze-blast-radius') {
        if (!run) throw new HttpError(403, 'Blast radius analysis requires an active agent run.')
        return runAnalyzeBlastRadiusTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 16 * 1024)),
        )
      }
      if (path === '/api/agent/daily-digest') {
        if (!run) throw new HttpError(403, 'Daily digest requires an active agent run.')
        return runDailyDigestTool(s, yield* serviceResult(body(request, 16 * 1024)))
      }
      if (path === '/api/agent/export-session-brief') {
        if (!run) throw new HttpError(403, 'Session brief export requires an active agent run.')
        return runExportSessionBriefTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 16 * 1024)),
        )
      }
      if (path === '/api/agent/linked-pr-plan') {
        if (!run) throw new HttpError(403, 'Linked PR planning requires an active agent run.')
        return runLinkedPrPlanTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024)))
      }
      if (path === '/api/agent/propose-project-rule') {
        if (!run) throw new HttpError(403, 'Rule proposals require an active agent run.')
        return yield* serviceResult(
          runProposeProjectRuleTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024))),
        )
      }
      if (path === '/api/agent/env-doctor') {
        if (!run) throw new HttpError(403, 'Environment doctor requires an active agent run.')
        return yield* serviceResult(
          runEnvDoctorTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024))),
        )
      }
      if (path === '/api/agent/visual-diff') {
        if (!run) throw new HttpError(403, 'Visual diff requires an active agent run.')
        return yield* serviceResult(
          runVisualDiffTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024))),
        )
      }
      if (path === '/api/agent/code-intel') {
        if (!run) throw new HttpError(403, 'Code intelligence requires an active agent run.')
        return yield* serviceResult(
          runCodeIntelTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (path === '/api/agent/verify-run') {
        if (!run) throw new HttpError(403, 'Verify runs require an active agent run.')
        return yield* serviceResult(
          runVerifyRunTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024)), {
            readOnly: Boolean(run.readOnly),
            terminalsDisabled: !isUnrestrictedCommandGrant({
              readOnly: Boolean(run.readOnly),
              sandboxMode: run.sandboxMode,
            }),
            ...(run.signal ? { signal: run.signal } : {}),
          }),
        )
      }
      if (path === '/api/agent/git-context') {
        if (!run) throw new HttpError(403, 'Git context requires an active agent run.')
        return yield* serviceResult(
          runGitContextTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/terminal-query') {
        if (!run) throw new HttpError(403, 'Terminal query requires an active agent run.')
        return runTerminalQueryTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024)))
      }
      if (path === '/api/agent/context-control') {
        if (!run) throw new HttpError(403, 'Context control requires an active agent run.')
        return runContextControlTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 64 * 1024)),
          Boolean(run.readOnly),
        )
      }
      if (path === '/api/agent/forge-work') {
        if (!run) throw new HttpError(403, 'Forge work requires an active agent run.')
        return yield* serviceResult(
          runForgeWorkTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/code-review') {
        if (!run) throw new HttpError(403, 'Code review requires an active agent run.')
        return yield* serviceResult(
          runCodeReviewTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/doc-extract') {
        if (!run) throw new HttpError(403, 'Document extraction requires an active agent run.')
        return yield* serviceResult(
          runDocExtractTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024))),
        )
      }
      if (path === '/api/agent/dev-servers') {
        if (!run) throw new HttpError(403, 'Dev server controls require an active agent run.')
        const host = request.headers.host
        const origin = host ? `http://${host}` : undefined
        return yield* serviceResult(
          runDevServersTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            origin,
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/worktree-ops') {
        if (!run) throw new HttpError(403, 'Worktree operations require an active agent run.')
        return yield* serviceResult(
          runWorktreeOpsTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/usage-telemetry') {
        if (!run) throw new HttpError(403, 'Usage telemetry requires an active agent run.')
        return runUsageTelemetryTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024)))
      }
      if (path === '/api/agent/semantic-search') {
        if (!run) throw new HttpError(403, 'Semantic search requires an active agent run.')
        return yield* serviceResult(
          runSemanticSearchTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024))),
        )
      }
      if (path === '/api/agent/guardrails-bench') {
        if (!run) throw new HttpError(403, 'Guardrails & bench requires an active agent run.')
        return yield* serviceResult(
          runGuardrailsBenchTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/workspace-intel') {
        if (!run) throw new HttpError(403, 'Workspace intel requires an active agent run.')
        return yield* serviceResult(
          runWorkspaceIntelTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024))),
        )
      }
      if (path === '/api/agent/studio-leapfrog') {
        if (!run) throw new HttpError(403, 'Studio leapfrog requires an active agent run.')
        return yield* serviceResult(
          s.leapfrog.runMcpTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
            {
              terminalsDisabled: !isUnrestrictedCommandGrant({
                readOnly: Boolean(run.readOnly),
                sandboxMode: run.sandboxMode,
              }),
              ...(run.signal ? { signal: run.signal } : {}),
            },
          ),
        )
      }
      if (path === '/api/agent/bot-intelligence') {
        if (!run) throw new HttpError(403, 'Bot intelligence requires an active agent run.')
        return s.botIntelligence.runMcpTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 64 * 1024)),
          Boolean(run.readOnly),
        )
      }
      if (path === '/api/agent/operation') {
        if (!run) throw new HttpError(403, 'Operation receipts require an active agent run.')
        return yield* serviceResult(
          runOperationTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/workspace-bundle') {
        if (!run) throw new HttpError(403, 'Workspace bundles require an active agent run.')
        return yield* serviceResult(
          runWorkspaceBundleTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/watch') {
        if (!run) throw new HttpError(403, 'Event watches require an active agent run.')
        return yield* serviceResult(
          runWatchTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/ui-flow') {
        if (!run) throw new HttpError(403, 'UI flows require an active agent run.')
        return yield* serviceResult(
          runUiFlowTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 64 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/room') {
        if (!run) throw new HttpError(403, 'Room participation requires an active agent run.')
        return yield* serviceResult(
          runRoomTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/bot-ask') {
        if (!run) throw new HttpError(403, 'Bot asks require an active agent run.')
        return runBotAskTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 32 * 1024)),
          Boolean(run.readOnly),
        )
      }
      if (path === '/api/agent/desktop-cua') {
        if (!run) throw new HttpError(403, 'Desktop CUA requires an active agent run.')
        return yield* serviceResult(
          runDesktopCuaTool(
            s,
            run.taskId,
            yield* serviceResult(body(request, 32 * 1024)),
            Boolean(run.readOnly),
          ),
        )
      }
      if (path === '/api/agent/prepare-proposal') {
        if (!run) throw new HttpError(403, 'Prepare proposals require an active agent run.')
        return runPrepareProposalTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      throw new HttpError(404, 'Not found')
    }),
  )
}
