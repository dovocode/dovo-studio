import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { runBotMcpTool } from '../../agent-tools/bot-mcp.js'
import { runBotItemTool } from '../../agent-tools/bot-items.js'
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

const AGENT_TOOLS_ROUTE_PATHS = new Set([
  '/api/agent/bot-mcp',
  '/api/agent/bot-item',
  '/api/agent/task-checkpoint',
  '/api/agent/bot-suggest',
  '/api/agent/model-race',
  '/api/agent/thread-wait-barrier',
  '/api/agent/thread-grouping',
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
])

export function isAgentToolsRoute(method: string | undefined, path: string): boolean {
  return method === 'POST' && AGENT_TOOLS_ROUTE_PATHS.has(path)
}

export function agentToolsRoute(
  request: IncomingMessage,
  path: string,
  run: { taskId: string; readOnly?: boolean } | undefined,
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (path === '/api/agent/bot-mcp') {
        if (!run) throw new HttpError(403, 'Bot MCP updates require an active agent run.')
        return runBotMcpTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      if (path === '/api/agent/bot-item') {
        if (!run) throw new HttpError(403, 'Bot item actions require an active agent run.')
        const payload = yield* serviceResult(body(request, 64 * 1024))
        return runBotItemTool(s, run.taskId, payload, Boolean(run.readOnly))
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
          runModelRaceTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (path === '/api/agent/thread-wait-barrier') {
        if (!run) throw new HttpError(403, 'Thread wait barriers require an active agent run.')
        return yield* serviceResult(
          runThreadWaitBarrierTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (path === '/api/agent/thread-grouping') {
        if (!run) throw new HttpError(403, 'Thread grouping requires an active agent run.')
        return runThreadGroupingTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      if (path === '/api/agent/diff-hunks') {
        if (!run) throw new HttpError(403, 'Diff hunk tools require an active agent run.')
        return yield* serviceResult(
          runDiffHunksTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (path === '/api/agent/second-model-review') {
        if (!run) throw new HttpError(403, 'Second-model reviews require an active agent run.')
        return yield* serviceResult(
          runSecondModelReviewTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (path === '/api/agent/recall-context') {
        if (!run) throw new HttpError(403, 'Context recall requires an active agent run.')
        return runRecallContextTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      if (path === '/api/agent/checkpoint-rewind') {
        if (!run) throw new HttpError(403, 'Checkpoint rewind requires an active agent run.')
        return yield* serviceResult(
          runCheckpointRewindTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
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
      throw new HttpError(404, 'Not found')
    }),
  )
}
