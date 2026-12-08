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

const AGENT_TOOLS_ROUTE_PATHS = new Set([
  '/api/agent/bot-mcp',
  '/api/agent/bot-item',
  '/api/agent/task-checkpoint',
  '/api/agent/bot-suggest',
  '/api/agent/model-race',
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
      throw new HttpError(404, 'Not found')
    }),
  )
}
