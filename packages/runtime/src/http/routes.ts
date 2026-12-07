import {
  botWakeupToolInputSchema,
  studioExtensionCommandSchema,
  studioSourcePolicyRequestSchema,
} from '@dovo/protocol'
import { checkCodeAccess } from '../agent-tools/code-access.js'
import { visionTool } from '../vision/tool.js'
import { attachmentOcr } from '../vision/attachment-ocr.js'
import {
  attachmentOcrRequestSchema,
  attachmentIdsSchema,
  taskSearchScopeSchema,
} from '@dovo/protocol'
import { databaseSpace } from '../storage/database-space.js'
import { conversationRead, conversationReadSchema } from '../agent-tools/conversation-read.js'
import { productHelp, productHelpSchema } from '../agent-tools/product-help.js'
import { proposeBotSkill } from '../agent-tools/bot-skills.js'
import { runBotMcpTool } from '../agent-tools/bot-mcp.js'
import {
  runCheckpointRewindTool,
  runDiffHunksTool,
  runLivePreviewTool,
  runModelRaceTool,
  runRecallContextTool,
  runSecondModelReviewTool,
} from '../agent-tools/workflow-tools.js'
import {
  runAnalyzeBlastRadiusTool,
  runCheckFileCollisionsTool,
  runDailyDigestTool,
  runEnvDoctorTool,
  runExportSessionBriefTool,
  runLinkedPrPlanTool,
  runProposeProjectRuleTool,
  runVisualDiffTool,
} from '../agent-tools/intelligence-tools.js'
import { workflowTool } from '../agent-tools/workflows.js'
import { dictationRoute } from './endpoints/dictation-routes.js'
import { searchRuntimeHistory } from './support/history-search.js'
import { attachmentArchiveRequestSchema, attachmentArchiveReadRequestSchema } from '@dovo/protocol'
import { listAttachmentArchive, readAttachmentArchive } from '../storage/attachment-archive.js'
import { attachmentDocumentPreview } from '../storage/document-preview.js'
import {
  STUDIO_BROWSER_SCOPE,
  STUDIO_TERMINAL_SCOPE,
  isPrivateBrowserProfile,
} from '@dovo/protocol'
import { usageHubs } from './endpoints/usage-hubs.js'
import { peerConfigSchema } from '@dovo/protocol'
import { sharingWriterConfigSchema } from '@dovo/protocol'
import { threadReplicaReadSchema } from '@dovo/protocol'
import { remoteDesktopRequestSchema, remoteDesktopUnlockSchema } from '@dovo/protocol'
import { serveRetrieval } from '../retrieval/host.js'
import { retrievalRequestSchema } from '../retrieval/request.js'
import { pullPeerScopeSchema } from '../retrieval/pulls.js'
import { requireLocalStudioUI, requireStudioPeerRegistration } from '../studio/local-ui.js'
import { studioTool } from '../studio/tools.js'
import { studioPeers, routedStudioTool } from '../studio/peers.js'
import { studioForwardPolicySchema, studioThreadCallerSchema } from '@dovo/protocol'
import { studioSessions } from '../studio/ui-sessions.js'
import { studioUIPollSchema } from '@dovo/protocol'
import { isRunToken } from '../auth/run-credentials.js'
import { codeToolCommand } from '../agent-tools/code-tools.js'
import {
  authorizeRunEndpoint,
  authorizeRunRoute,
  authenticateRuntimeOperation,
} from '../auth/run-authorization.js'
import { patchWorkspace } from './endpoints/workspace-patch.js'
import { threadStartReplay } from './endpoints/thread-start.js'
import { botsRoute } from './endpoints/bots-routes.js'
import { pickModelRaceWinner, startModelRace } from './endpoints/model-race.js'
import {
  dismissThreadAction,
  reviewThreadAction,
  prepareThreadAction,
  sendThreadActionEffect,
} from '../agent-tools/thread-actions.js'
import { taskListAction } from './endpoints/task-list-action.js'
import { pullCommentReceiptId, pullCommentStatus } from './endpoints/pull-comment-receipts.js'
import { pullCommentSubmissionSchema } from '@dovo/protocol'
import {
  linearConnectionCommandSchema,
  linearIssueActionsQuerySchema,
  linearIssueActionSchema,
} from '@dovo/protocol'
import { agentBrowserRequestSchema } from '../previews/agent-browser.js'
import {
  saveAgentBrowserDownload,
  uploadAgentBrowserFiles,
} from '../previews/agent-browser-files.js'
import { linkedThreadReadSchema, taskWaitingRequestSchema } from '@dovo/protocol'
import { readLinkedThread } from '../studio/linked-thread.js'
import { McpError } from '@modelcontextprotocol/sdk/types.js'
import { taskWaiting } from './endpoints/task-waiting.js'
import { reviewRoute } from './endpoints/review-routes.js'
import {
  shareTaskFile,
  openTaskFile,
  taskFileLocation,
  readTaskVisualization,
} from './endpoints/task-files.js'
import { readTaskImage } from './endpoints/task-images.js'
import { deviceHostRoute } from './endpoints/device-host-routes.js'
import { memoryRoute } from './endpoints/memory-routes.js'
import { problemReportRoute } from './endpoints/problem-report-routes.js'
import { linkedProjectsTool } from '../scm/tasks/linked-project-tools.js'
import { agentInteraction } from '../agent-tools/interactions.js'
import { secureInputTool } from '../agent-tools/secure-input-route.js'
import { secureInputReplySchema } from '@dovo/protocol'
import { agentPipeline } from '../scm/tasks/agent-pipeline.js'
import { pipelineWatchRequestSchema } from '../scm/tasks/pipeline-watch.js'
import { runtimeDiagnostics } from './diagnostics.js'
import { cuaCheckRequest, cuaActionRequest } from '@dovo/protocol'
import { pullRequestWatchRequestSchema } from '../scm/tasks/pull-request-watch.js'
import { checkCua, cuaAction } from '../computer-use/cua.js'
import {
  subagentSpawnSchema,
  subagentListSchema,
  subagentReadSchema,
  subagentSendSchema,
  subagentAnswerSchema,
} from '@dovo/protocol'
import {
  spawnChild,
  listChildren,
  readChild,
  waitChild,
  cancelChild,
  sendChild,
  answerChild,
} from '../studio/subagents.js'
import { compactActivityEvents } from '@dovo/protocol'
import { recoverableMutation } from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { mcpAppRpcSchema, MAX_PROBLEM_REPORT_BYTES } from '@dovo/protocol'
import {
  artifactFeedPreviewSchema,
  artifactFeedEnableSchema,
  uuidSchema as feedUuidSchema,
} from '@dovo/protocol'
import {
  ARTIFACT_MAX_BYTES,
  artifactCreateSchema,
  artifactUpdateSchema,
  artifactReadSchema,
  artifactPdfRequestSchema,
  artifactMhtmlRequestSchema,
  artifactPngRequestSchema,
  artifactDeleteSchema,
  artifactAttachSchema,
  artifactScopeSchema,
  artifactFile,
  artifactPreviewHtml,
} from '@dovo/protocol'
import { mutableArray } from '@dovo/protocol'
import { runtimeSnapshot } from './support/runtime-snapshot.js'
import { deferConversationPageCheckpoints } from './support/checkpoint-previews.js'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { usageHistory } from './endpoints/usage-history.js'
import { usageLimits } from './endpoints/usage-limits.js'
import { usageResets } from './endpoints/usage-resets.js'
import { PAIRING_PROTOCOL_VERSION } from '@dovo/protocol'
import { routeProgram, serviceResult } from './support/effect.js'
import { recentConversationMessages, uuidSchema } from '@dovo/protocol'
import { mutableStruct } from '@dovo/protocol'
import { minValue, maxValue, decode } from '@dovo/protocol'
import {
  previewActionSchema,
  browserProfilesSaveSchema,
  remoteBrowserOpenSchema,
  remoteBrowserCloseSchema,
  messageObservationsRequestSchema,
  browserElementPointSchema,
  simulatorInputSchema,
} from '@dovo/protocol'
import { hostname } from 'node:os'
import { trackRequest } from './support/request-activity.js'
import { desktopUpdate } from './desktop-updates.js'
import { serverUpdateStatus, startServerUpdate } from './server-updates.js'
import { defaultShell } from '../terminal/shell.js'
import { agentsRoute } from './endpoints/agents-routes.js'
import { botPluginCommand, botPluginToolSchema } from '../agents/plugins/bot-plugins.js'
import { terminalsRoute } from './endpoints/terminals-routes.js'
import { jobsRoute } from './endpoints/jobs-routes.js'
import { dashboardsRoute } from './endpoints/dashboards-routes.js'
import {
  agentDashboardAction,
  agentDashboardCommand,
  agentDashboardReadActions,
} from '../dashboards/agent-command.js'
import { scmRoute } from './endpoints/scm-routes.js'
import { projectTransferRoute } from './endpoints/project-transfer-routes.js'
import type { IncomingMessage } from 'node:http'
import { Schema, Effect } from 'effect'
import {
  peerRelayProviderSchema,
  customTurnSchema,
  runtimeConnectionModeSchema,
} from '@dovo/protocol'
import {
  buildModelScorecard,
  evaluateShadowCiEligibility,
  runEmpiricalExperimentEndpoint,
} from '../agent-tools/empirical-oracle.js'
import { runAutonomousBisect, runShadowReplay } from '../agent-tools/shadow-replay.js'
import {
  evaluateFormalGuardrails,
  prepareShadowCiFix,
  prepareThreadTeleport,
  runQuantumBenchmarks,
} from '../agent-tools/frontier-engines.js'
import {
  buildAdversarialReviewPlan,
  buildOvernightChaosSuite,
  compileTactileRemote,
  createRunnableReviewSlice,
  evaluateDeviceReleaseGate,
  inferThresholdStateMachine,
  locateComponentsFromVisionOcr,
} from '../agent-tools/moonshot-labs.js'
import { buildBotStandup, verifyClaimsAgainstChecks, workspaceSchema } from '@dovo/protocol'
import type { Services } from '../services.js'
import { RuntimeServices } from '../runtime-services.js'
import { HttpError, runtimeOperation, type RuntimeFailure } from '../errors.js'
import type { PeerOrigin } from './peer-connections.js'
import { body } from './support/body.js'
import { hashSecret, equalSecret } from '../auth/devices.js'
import { clearLastCrash } from '../storage/last-crash.js'
import { StateProtocolError, STATE_MAX_EXCHANGE_BYTES } from '@dovo/durable-connections'
const idSchema = maxValue(minValue(Schema.String, 1), 200)
// Unauthenticated routes read at most what they need before any credential is checked.
const PAIRING_BODY_LIMIT = 4 * 1024
// A webhook payload is copied into the run record and the task's first message.
const WEBHOOK_BODY_LIMIT = 256 * 1024
const PAIRING_PATHS = [
  '/api/pair/request',
  '/api/pair/claim',
  '/api/pair/cancel',
  '/api/pair/confirm',
]
/** Internet tunnels reach the runtime over loopback, so they are authorized by their own
 * provenance: one paired device per room, and pairing alone over a bootstrap invitation. */
function authorizePeer(s: Services, peer: PeerOrigin, method?: string, path?: string, token = '') {
  if (method === 'GET' && path === '/health') return
  if (method === 'POST' && path && PAIRING_PATHS.includes(path)) return
  if (isRunToken(token))
    throw new HttpError(403, 'Agent credentials are not accepted over internet connections')
  if (!peer.deviceId) {
    // A bootstrap tunnel may only exchange the device it claimed for that device's own room.
    if (
      method === 'POST' &&
      path === '/api/runtime/peer/enable' &&
      peer.claimed(s.devices.authenticate(token).id)
    )
      return
    throw new HttpError(403, 'This pairing connection can only complete pairing')
  }
  if (s.devices.authenticate(token).id !== peer.deviceId)
    throw new HttpError(403, 'This internet connection belongs to another device')
}
export function route(
  request: IncomingMessage,
  url: URL,
  addresses: () => { name: string; address: string }[] = () => [],
  internal = false,
  receipted = false,
  peer?: PeerOrigin,
): Effect.Effect<unknown, RuntimeFailure, RuntimeServices> {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const method = request.method,
        path = url.pathname
      const token = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
      if (peer) authorizePeer(s, peer, method, path, token)
      // Tunneled sockets originate on loopback; they must never satisfy a local-only check.
      const remoteAddress = peer ? undefined : request.socket.remoteAddress
      if (isRunToken(token)) authorizeRunEndpoint(s, token, method, path)
      const run = isRunToken(token)
        ? authorizeRunRoute(
            s,
            token,
            method,
            path,
            yield* serviceResult(
              body(
                request,
                ['/api/artifacts/create', '/api/artifacts/update'].includes(path)
                  ? ARTIFACT_MAX_BYTES * 6 + 128 * 1024
                  : ['/api/agent/code-tools', '/api/agent/vision'].includes(path)
                    ? 9 * 1024 * 1024
                    : path === '/api/agent/mcp-events'
                      ? 64 * 1024
                      : undefined,
              ),
            ),
          )
        : undefined
      if (run && request.headers['x-dovo-code-mode'] === '1') checkCodeAccess(s.store, run)
      if (method === 'GET' && path === '/health')
        return yield* serviceResult({
          ok: true,
          service: 'dovo-runtime',
          version: 1,
          runtimeId: s.runtimeId,
        })
      if (method === 'POST' && path === '/api/pair/request') {
        const input = decode(
          mutableStruct({
            protocolVersion: Schema.optional(Schema.Number),
            code: Schema.String.pipe(Schema.check(Schema.isPattern(/^\d{8}$/))),
            name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 100),
          }),
          yield* serviceResult(body(request, PAIRING_BODY_LIMIT)),
        )
        if (input.protocolVersion !== PAIRING_PROTOCOL_VERSION)
          throw new HttpError(426, 'Update this app before pairing with this runtime.')
        const pairing = s.pairing.request(
          input.code,
          input.name,
          peer ? `internet:${peer.deviceId ?? 'pairing'}` : (remoteAddress ?? 'unknown'),
        )
        peer?.extend(Date.parse(pairing.expiresAt))
        return yield* serviceResult(pairing)
      }
      if (
        method === 'POST' &&
        (path === '/api/pair/claim' || path === '/api/pair/cancel' || path === '/api/pair/confirm')
      ) {
        const input = decode(
          mutableStruct({
            id: idSchema,
            secret: minValue(Schema.String, 20),
          }),
          yield* serviceResult(body(request, PAIRING_BODY_LIMIT)),
        )
        if (path === '/api/pair/claim') {
          const claim = s.pairing.claim(input.id, input.secret)
          if (peer && claim.token) peer.claim(s.devices.authenticate(claim.token).id)
          return yield* serviceResult(claim)
        }
        return yield* serviceResult(
          path === '/api/pair/cancel'
            ? s.pairing.cancel(input.id, input.secret)
            : s.pairing.confirm(input.id, input.secret),
        )
      }
      const segments = path.split('/').filter(Boolean)
      if (
        method === 'POST' &&
        segments[0] === 'api' &&
        segments[1] === 'webhooks' &&
        segments.length === 3
      ) {
        s.policy.require('webhookTasks')
        const id = segments[2],
          row = decode(
            Schema.UndefinedOr(
              mutableStruct({
                value: Schema.String,
              }),
            ),
            s.db.prepare('SELECT value FROM documents WHERE id=?').get(`webhook:${id}`),
          )
        if (!row || !equalSecret(hashSecret(token), row.value))
          throw new HttpError(401, 'Invalid webhook credential')
        const flow = s.store.get().automations.find((f) => f.id === id)
        if (
          !flow?.enabled ||
          !flow.nodes.some((n) => n.data.kind === 'trigger' && n.data.trigger === 'webhook')
        )
          throw new HttpError(409, 'Webhook automation is disabled')
        trackRequest(request, s.activity, id, 'Webhook received')
        const payload = yield* serviceResult(body(request, WEBHOOK_BODY_LIMIT))
        const key = decode(idSchema, request.headers['x-idempotency-key'])
        return yield* serviceResult({
          id: s.jobs.start(id, `webhook:${key}`, payload),
        })
      }
      if (method === 'POST' && path === '/api/mcp-apps/proxy') {
        s.mcpApps.authenticateProxy(token)
        const input = decode(
          mutableStruct({ method: Schema.String, params: Schema.optional(Schema.Unknown) }),
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return yield* serviceResult(
          s.mcpApps.proxy(token, input.method, input.params).then(
            (result) => ({ result }),
            (error: unknown) => {
              if (!(error instanceof McpError)) throw error
              return { error: { code: error.code, message: error.message, data: error.data } }
            },
          ),
        )
      }
      const device = run ? { id: `run:${run.runId}`, owner: false } : s.devices.authenticate(token)
      if (
        s.peers.internet.contains(device.id) &&
        (!peer || !s.peers.internet.authorized(device.id))
      )
        throw new HttpError(403, 'Account access requires an authorized Dovo Connect tunnel')
      if (
        method === 'POST' &&
        (path === '/api/remote-desktop' || path === '/api/remote-desktop/unlock-ticket')
      ) {
        if (run || request.headers['x-dovo-agent-access'] === '1')
          throw new HttpError(403, 'Remote desktop is available only to paired human clients.')
        if (path === '/api/remote-desktop/unlock-ticket') {
          if (process.platform !== 'darwin')
            throw new HttpError(409, 'In-Studio unlocking requires macOS Screen Sharing.')
          const { id } = decode(
            remoteDesktopUnlockSchema,
            yield* serviceResult(body(request, 4096)),
          )
          s.remoteDesktop.authorizeUnlock(id, device.id, () => s.devices.authenticate(token))
          return { ticket: s.tickets.issue(token, `remote-desktop-unlock:${id}`) }
        }
        const input = decode(
          remoteDesktopRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        return yield* serviceResult(
          s.remoteDesktop.request(
            input,
            device.id,
            s.devices.list().find((entry) => entry.id === device.id)?.name ?? 'Host',
            () => {
              s.devices.authenticate(token)
            },
          ),
        )
      }
      const agentDeviceAccess = !!run || request.headers['x-dovo-agent-access'] === '1'
      const requirePreviewTask = (taskId: string) => {
        if (taskId !== STUDIO_TERMINAL_SCOPE) s.store.taskSummary(taskId)
        else if (agentDeviceAccess)
          throw new HttpError(403, 'Terminal device previews require a paired client')
      }
      if (path === '/api/tasks/pending-harness' && agentDeviceAccess)
        throw new HttpError(403, 'Pending model changes require a paired human client.')
      if (method === 'POST' && path === '/api/agent/conversation')
        return conversationRead(
          s.store,
          decode(conversationReadSchema, yield* serviceResult(body(request, 4096))),
        )
      if (method === 'POST' && path === '/api/agent/help')
        return productHelp(decode(productHelpSchema, yield* serviceResult(body(request, 4096))))
      if (method === 'POST' && path === '/api/secure-input/submit') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Secure input requires a paired human client.')
        return yield* serviceResult(
          s.secureInputs.submit(
            decode(secureInputReplySchema, yield* serviceResult(body(request, 140 * 1024))),
            device.id,
          ),
        )
      }
      if (
        method === 'POST' &&
        (path === '/api/secure-input/cancel' || path === '/api/secure-input/status')
      ) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Secure input requires a paired human client.')
        const { taskId, id } = decode(
          mutableStruct({ taskId: idSchema, id: idSchema }),
          yield* serviceResult(body(request, 4096)),
        )
        return path.endsWith('/status')
          ? s.secureInputs.status(taskId, id)
          : s.secureInputs.cancel(taskId, id, 'user')
      }
      if (method === 'POST' && path === '/api/agent/secure-input') {
        if (!run) throw new HttpError(403, 'Secure input tools require an active agent run.')
        return yield* serviceResult(
          secureInputTool(s, yield* serviceResult(body(request, 300 * 1024)), run.runId),
        )
      }
      if (agentDeviceAccess && path === '/api/agents/secrets/check')
        throw new HttpError(403, 'Secret reference checks require a paired human client.')
      if (agentDeviceAccess && (path === '/api/agents/mcp/oauth' || path === '/api/agents/plugins'))
        throw new HttpError(403, 'MCP sign-in and agent plugins require a paired human client.')
      if (agentDeviceAccess && path.startsWith('/api/agents/instructions/'))
        throw new HttpError(403, 'Harness instruction files require a paired human client.')
      if (
        path === '/api/device-hosts' ||
        path.startsWith('/api/device-hosts/') ||
        path.startsWith('/api/device-host/')
      )
        return yield* serviceResult(deviceHostRoute(request, path, s, token, device.id))
      if (
        method === 'POST' &&
        ['/api/runtime/storage', '/api/runtime/storage/recover'].includes(path)
      ) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Database maintenance requires a paired human client.')
        if (path === '/api/runtime/storage') return yield* serviceResult(databaseSpace(s.db))
        decode(
          mutableStruct({ confirm: Schema.Literal(true) }),
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(
          (async () => {
            const lease = s.tasks.prepareMaintenance()
            try {
              return await s.databaseSpace.recover()
            } finally {
              s.tasks.cancelRestart(lease.id)
            }
          })(),
        )
      }
      if (method === 'POST' && ['/api/runtime/diagnostics', '/api/runtime/backup'].includes(path)) {
        if (!device.owner)
          throw new HttpError(403, 'Only the runtime host can manage diagnostics and backups')
        return yield* serviceResult(
          path === '/api/runtime/backup'
            ? s.backups.create()
            : runtimeDiagnostics(s, Date.now(), true),
        )
      }
      if (method === 'POST' && path === '/api/threads/linked/read') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Linked thread previews require a paired client.')
        const input = decode(linkedThreadReadSchema, yield* serviceResult(body(request, 4096)))
        return yield* serviceResult(readLinkedThread(s, input, () => s.devices.authenticate(token)))
      }
      if (method === 'POST' && path === '/api/tasks/waiting')
        return yield* serviceResult(
          taskWaiting(
            s,
            decode(taskWaitingRequestSchema, yield* serviceResult(body(request, 4096))),
          ),
        )
      if (method === 'POST' && path === '/api/linked-projects') {
        if (!run) throw new HttpError(403, 'Linked project tools require an active agent run')
        return yield* serviceResult(linkedProjectsTool(s, yield* serviceResult(body(request))))
      }
      if (method === 'POST' && path === '/api/agent/skill-proposal') {
        if (!run) throw new HttpError(403, 'Skill proposals require an active agent run.')
        return proposeBotSkill(s, run.taskId, yield* serviceResult(body(request, 32000)))
      }
      if (method === 'POST' && path === '/api/agent/bot-wakeup') {
        if (!run) throw new HttpError(403, 'Bot wake-ups require an active agent run.')
        const task = s.store.taskSummary(run.taskId)
        if (!task.bot || task.archivedAt)
          throw new HttpError(403, 'Only Bot coordinators can schedule wake-ups.')
        const raw = yield* serviceResult(body(request, 16 * 1024))
        const command =
          raw && typeof raw === 'object' && 'command' in raw
            ? decode(botWakeupToolInputSchema, (raw as { command: unknown }).command)
            : decode(botWakeupToolInputSchema, raw)
        if (command.action === 'list') return { wakeups: s.botWakeups.list(run.taskId) }
        if (command.action === 'cancel') {
          if (!command.wakeupId) throw new HttpError(400, 'Provide wakeupId to cancel a wake-up.')
          s.botWakeups.remove(run.taskId, command.wakeupId)
          return { cancelled: command.wakeupId, wakeups: s.botWakeups.list(run.taskId) }
        }
        if (command.action === 'toggle') {
          if (!command.wakeupId || command.enabled === undefined)
            throw new HttpError(400, 'Provide wakeupId and enabled to toggle a wake-up.')
          const wakeup = s.botWakeups.toggle(run.taskId, command.wakeupId, command.enabled)
          return { wakeup }
        }
        if (!command.label || !command.prompt)
          throw new HttpError(400, 'Provide label and prompt to schedule a wake-up.')
        const wakeup = s.botWakeups.upsert(
          run.taskId,
          {
            wakeupId: command.wakeupId,
            label: command.label,
            prompt: command.prompt,
            kind: command.kind ?? (command.schedule ? 'recurring' : 'once'),
            delayMinutes: command.delayMinutes,
            wakeAt: command.wakeAt,
            schedule: command.schedule,
            timezone: command.timezone,
            enabled: command.enabled ?? true,
          },
          'bot',
        )
        return { wakeup }
      }
      if (method === 'POST' && path === '/api/agent/bot-mcp') {
        if (!run) throw new HttpError(403, 'Bot MCP updates require an active agent run.')
        return runBotMcpTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      if (method === 'POST' && path === '/api/agent/model-race') {
        if (!run) throw new HttpError(403, 'Model races require an active agent run.')
        return yield* serviceResult(
          runModelRaceTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/diff-hunks') {
        if (!run) throw new HttpError(403, 'Diff hunk tools require an active agent run.')
        return yield* serviceResult(
          runDiffHunksTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/second-model-review') {
        if (!run) throw new HttpError(403, 'Second-model reviews require an active agent run.')
        return yield* serviceResult(
          runSecondModelReviewTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/recall-context') {
        if (!run) throw new HttpError(403, 'Context recall requires an active agent run.')
        return runRecallContextTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024)))
      }
      if (method === 'POST' && path === '/api/agent/checkpoint-rewind') {
        if (!run) throw new HttpError(403, 'Checkpoint rewind requires an active agent run.')
        return yield* serviceResult(
          runCheckpointRewindTool(s, run.taskId, yield* serviceResult(body(request, 64 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/live-preview') {
        if (!run) throw new HttpError(403, 'Live preview discovery requires an active agent run.')
        const host = request.headers.host
        const origin = host ? `http://${host}` : undefined
        return yield* serviceResult(
          runLivePreviewTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024)), origin),
        )
      }
      if (method === 'POST' && path === '/api/agent/check-file-collisions') {
        if (!run) throw new HttpError(403, 'File collision checks require an active agent run.')
        return runCheckFileCollisionsTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 16 * 1024)),
        )
      }
      if (method === 'POST' && path === '/api/agent/analyze-blast-radius') {
        if (!run) throw new HttpError(403, 'Blast radius analysis requires an active agent run.')
        return runAnalyzeBlastRadiusTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 16 * 1024)),
        )
      }
      if (method === 'POST' && path === '/api/agent/daily-digest') {
        if (!run) throw new HttpError(403, 'Daily digest requires an active agent run.')
        return runDailyDigestTool(s, yield* serviceResult(body(request, 16 * 1024)))
      }
      if (method === 'POST' && path === '/api/agent/export-session-brief') {
        if (!run) throw new HttpError(403, 'Session brief export requires an active agent run.')
        return runExportSessionBriefTool(
          s,
          run.taskId,
          yield* serviceResult(body(request, 16 * 1024)),
        )
      }
      if (method === 'POST' && path === '/api/agent/linked-pr-plan') {
        if (!run) throw new HttpError(403, 'Linked PR planning requires an active agent run.')
        return runLinkedPrPlanTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024)))
      }
      if (method === 'POST' && path === '/api/agent/propose-project-rule') {
        if (!run) throw new HttpError(403, 'Rule proposals require an active agent run.')
        return yield* serviceResult(
          runProposeProjectRuleTool(s, run.taskId, yield* serviceResult(body(request, 32 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/env-doctor') {
        if (!run) throw new HttpError(403, 'Environment doctor requires an active agent run.')
        return yield* serviceResult(
          runEnvDoctorTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/visual-diff') {
        if (!run) throw new HttpError(403, 'Visual diff requires an active agent run.')
        return yield* serviceResult(
          runVisualDiffTool(s, run.taskId, yield* serviceResult(body(request, 16 * 1024))),
        )
      }
      if (method === 'POST' && path === '/api/agent/skill') {
        if (!run) throw new HttpError(403, 'Skill reads require an active agent run')
        const input = decode(
          Schema.Struct({ name: Schema.String }),
          yield* serviceResult(body(request, 4096)),
        )
        const skill = run.skills?.find((item) => item.name === input.name)
        if (!skill) throw new HttpError(404, 'Skill is not enabled for this run')
        return skill
      }
      if (method === 'POST' && path === '/api/agent/workflow') {
        if (!run) throw new HttpError(403, 'Workflows require an active agent run')
        const input = decode(
          Schema.Struct({ taskId: Schema.String, command: Schema.Unknown }),
          yield* serviceResult(body(request, 32 * 1024)),
        )
        return workflowTool(s, input.taskId, run.runId, input.command)
      }
      if (method === 'POST' && path === '/api/agent/studio-extensions') {
        if (!run) throw new HttpError(403, 'Extension tools require an active agent run.')
        const input = decode(
          Schema.Struct({
            taskId: Schema.String,
            parentRunId: Schema.String,
            command: Schema.Union([studioExtensionCommandSchema, botPluginToolSchema]),
          }),
          yield* serviceResult(body(request)),
        )
        if (input.command.action === 'plugins') {
          const plugins = input.command.plugins
          return yield* runtimeOperation(async () => {
            const controller = new AbortController()
            const abort = () => controller.abort()
            request.socket.once('close', abort)
            try {
              return await botPluginCommand(
                s,
                run,
                plugins,
                AbortSignal.any([run.signal, controller.signal]),
                () => {
                  authorizeRunRoute(s, token, method, path, input)
                },
              )
            } finally {
              request.socket.off('close', abort)
            }
          })
        }
        const command = input.command
        return yield* runtimeOperation(() =>
          Promise.resolve(
            s.studioExtensions.command(
              command,
              () => {
                authorizeRunRoute(s, token, method, path, input)
              },
              { taskId: run.taskId, readOnly: run.readOnly },
            ),
          ),
        )
      }
      if (method === 'POST' && path === '/api/agent/dashboards') {
        if (!run) throw new HttpError(403, 'Dashboard tools require an active agent run')
        const input = decode(
          Schema.Struct({ taskId: Schema.String, command: Schema.Unknown }),
          yield* serviceResult(body(request, 1024 * 1024)),
        )
        if (
          run.readOnly &&
          !agentDashboardReadActions.includes(agentDashboardAction(input.command))
        )
          throw new HttpError(403, 'This agent has read-only access to dashboards')
        return agentDashboardCommand(s.dashboards, input.command)
      }
      if (method === 'POST' && path === '/api/agent/a2ui') {
        if (!run) throw new HttpError(403, 'A2UI tools require an active agent run')
        const input = decode(
          Schema.Struct({ taskId: Schema.String, command: Schema.Unknown }),
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return yield* serviceResult(s.mcpApps.a2uiCommand(run.taskId, run.runId, input.command))
      }
      if (method === 'POST' && path === '/api/agent/mcp-events') {
        if (!run) throw new HttpError(403, 'MCP Events require an active agent run')
        const input = yield* serviceResult(body(request, 64 * 1024))
        const command = decode(Schema.Struct({ command: Schema.Unknown }), input).command
        return yield* runtimeOperation(async () => {
          const controller = new AbortController()
          const abort = () => controller.abort()
          request.socket.once('close', abort)
          try {
            return await s.mcpApps.eventCommand(
              run,
              command,
              AbortSignal.any([run.signal, controller.signal, AbortSignal.timeout(20000)]),
              run.signal,
              () => {
                authorizeRunRoute(s, token, method, path, input)
              },
            )
          } finally {
            request.socket.removeListener('close', abort)
          }
        })
      }
      if (method === 'POST' && ['/api/agent/code-tools', '/api/agent/vision'].includes(path)) {
        if (!run) throw new HttpError(403, 'Code tools require an active agent run')
        const input = decode(
          Schema.Struct({ taskId: Schema.String, command: Schema.Unknown }),
          yield* serviceResult(body(request, 9 * 1024 * 1024)),
        )
        return yield* runtimeOperation(async () => {
          const controller = new AbortController()
          const abort = () => controller.abort()
          request.once('aborted', abort)
          request.socket.once('close', abort)
          try {
            return await (path === '/api/agent/vision' ? visionTool : codeToolCommand)(
              s,
              run,
              input.command,
              AbortSignal.any([run.signal, controller.signal]),
              () => {
                authorizeRunRoute(s, token, method, path, { ...input, parentRunId: run.runId })
              },
            )
          } finally {
            request.off('aborted', abort)
            request.socket.off('close', abort)
          }
        })
      }
      if (method === 'POST' && path === '/api/agent/thread-prepare') {
        if (!run) throw new HttpError(403, 'Thread actions require an active agent run')
        const input = yield* serviceResult(body(request, 64 * 1024))
        return yield* runtimeOperation(() =>
          prepareThreadAction(s, input, run.runId, run.permissions),
        )
      }
      if (method === 'POST' && (path === '/api/agent/question' || path === '/api/agent/todos')) {
        if (!run) throw new HttpError(403, 'Agent interaction tools require an active agent run')
        return yield* serviceResult(
          agentInteraction(
            s,
            path === '/api/agent/question' ? 'question' : 'todos',
            yield* serviceResult(body(request)),
            run.runId,
          ),
        )
      }
      if (method === 'POST' && path === '/api/agent/pipeline') {
        if (!run?.pipelineWatching)
          throw new HttpError(403, 'Pipeline tools require an active run with pipeline access.')
        const input = yield* serviceResult(body(request, 4096))
        return yield* runtimeOperation(() => agentPipeline(s, input, run.readOnly))
      }
      if (method === 'POST' && path === '/api/pipeline-watch') {
        if (!device.owner && !run)
          throw new HttpError(403, 'Pipeline watches are controlled by the thread’s agent')
        const input = decode(pipelineWatchRequestSchema, yield* serviceResult(body(request, 8192)))
        return yield* serviceResult(s.pipelineWatch.command(input))
      }
      if (method === 'POST' && path === '/api/pull-request-watch') {
        if (!device.owner && !run)
          throw new HttpError(403, 'PR watches are controlled by the thread’s agent')
        const input = decode(
          pullRequestWatchRequestSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(s.pullRequestWatch.command(input))
      }
      if (method === 'POST' && path.startsWith('/api/subagents/')) {
        if (!device.owner && !run)
          throw new HttpError(403, 'Child agents are controlled by the parent agent')
        const raw = yield* serviceResult(body(request))
        if (path === '/api/subagents/spawn')
          return yield* serviceResult(spawnChild(s, decode(subagentSpawnSchema, raw), run))
        if (path === '/api/subagents/list') {
          return yield* serviceResult(listChildren(s, decode(subagentListSchema, raw), run))
        }
        if (path === '/api/subagents/answer')
          return yield* serviceResult(answerChild(s, decode(subagentAnswerSchema, raw), run))
        if (path === '/api/subagents/send')
          return yield* serviceResult(sendChild(s, decode(subagentSendSchema, raw), run))
        const input = decode(subagentReadSchema, raw)
        if (path === '/api/subagents/read') return yield* serviceResult(readChild(s, input, run))
        if (path === '/api/subagents/wait') return yield* serviceResult(waitChild(s, input, run))
        if (path === '/api/subagents/cancel')
          return yield* serviceResult(cancelChild(s, input, run))
        throw new HttpError(404, 'Unknown child agent action')
      }
      if (method === 'POST' && path.startsWith('/api/artifacts/')) {
        if (!s.preferences.get().enableArtifacts)
          throw new HttpError(403, 'Enable Dovo Artifacts in this computer’s settings first')
        if (path.startsWith('/api/artifacts/feed/')) {
          if (!path.endsWith('/status') && !path.endsWith('/stop')) s.policy.require('sharing')
          if (agentDeviceAccess || s.peers.internet.contains(device.id))
            throw new HttpError(403, 'A separately paired human client must approve artifact feeds')
          const input = yield* serviceResult(body(request, 32 * 1024))
          if (path.endsWith('/tools'))
            return yield* serviceResult(
              s.artifactFeeds.tools(decode(artifactReadSchema, input), device.id),
            )
          if (path.endsWith('/preview')) {
            const ref = decode(artifactFeedPreviewSchema, input)
            return yield* serviceResult(s.artifactFeeds.preview(ref, ref.query, device.id))
          }
          if (path.endsWith('/enable')) {
            const { previewId, credential } = decode(artifactFeedEnableSchema, input)
            return yield* serviceResult(s.artifactFeeds.enable(previewId, credential, device.id))
          }
          if (path.endsWith('/enable-encrypted')) {
            const { previewId, config } = decode(
              mutableStruct({ previewId: feedUuidSchema, config: sharingWriterConfigSchema }),
              input,
            )
            return yield* serviceResult(s.sharedThreads.enableFeed(previewId, config, device.id))
          }
          const ref = decode(
            mutableStruct({ ...artifactReadSchema.fields, publicationId: feedUuidSchema }),
            input,
          )
          if (path.endsWith('/status'))
            return s.artifactFeeds.status(ref, ref.publicationId, device.id)
          if (path.endsWith('/stop')) return s.artifactFeeds.stop(ref, ref.publicationId, device.id)
          throw new HttpError(404, 'Unknown artifact feed action')
        }
        if (path === '/api/artifacts/library')
          return yield* serviceResult({ artifacts: s.artifacts.library() })
        if (path === '/api/artifacts/delete') {
          const { taskId, id, expectedRevision } = decode(
            artifactDeleteSchema,
            yield* serviceResult(body(request, 4096)),
          )
          return yield* serviceResult(s.artifacts.delete(taskId, id, expectedRevision))
        }
        if (path === '/api/artifacts/attach') {
          const { taskId, id, targetTaskId, revision } = decode(
            artifactAttachSchema,
            yield* serviceResult(body(request, 4096)),
          )
          return yield* serviceResult({
            artifact: yield* serviceResult(s.artifacts.attach(taskId, id, targetTaskId, revision)),
          })
        }
        if (path === '/api/artifacts/download') {
          const { taskId, id, revision } = decode(
            artifactReadSchema,
            yield* serviceResult(body(request, 4096)),
          )
          return yield* serviceResult(s.artifacts.download(taskId, id, revision))
        }
        if (path === '/api/artifacts/html') {
          const { taskId, id, revision } = decode(
            artifactReadSchema,
            yield* serviceResult(body(request, 4096)),
          )
          const artifact = s.artifacts.read(taskId, id, revision)
          if (artifact.format !== 'html' && artifact.format !== 'svg')
            throw new HttpError(400, 'Interactive HTML export requires an HTML or SVG artifact')
          return {
            name: artifactFile(artifact).name.replace(/\.[^.]+$/, '.html'),
            mime: 'text/html',
            data: Buffer.from(artifactPreviewHtml(artifact.content), 'utf8').toString('base64'),
          }
        }
        if (path === '/api/artifacts/export-preview') {
          const { taskId, id, revision } = decode(
            artifactReadSchema,
            yield* serviceResult(body(request, 4096)),
          )
          return {
            content: yield* serviceResult(
              s.browsers.artifactExportPreview(s.artifacts.read(taskId, id, revision)),
            ),
          }
        }
        if (path === '/api/artifacts/mhtml') {
          const { taskId, id, revision, draftHtml } = decode(
            artifactMhtmlRequestSchema,
            yield* serviceResult(body(request, ARTIFACT_MAX_BYTES * 6 + 4096)),
          )
          const saved = s.artifacts.read(taskId, id, revision)
          const artifact =
            draftHtml === undefined
              ? saved
              : { ...saved, format: 'html' as const, content: draftHtml }
          const archive = yield* serviceResult(s.browsers.artifactMhtml(artifact))
          return {
            name: artifactFile(saved).name.replace(/\.[^.]+$/, '.mhtml'),
            mime: 'multipart/related',
            data: archive.toString('base64'),
          }
        }
        if (path === '/api/artifacts/pdf') {
          const { taskId, id, revision, options, draftHtml } = decode(
            artifactPdfRequestSchema,
            yield* serviceResult(body(request, ARTIFACT_MAX_BYTES * 6 + 4096)),
          )
          const saved = s.artifacts.read(taskId, id, revision)
          const artifact =
            draftHtml === undefined
              ? saved
              : { ...saved, format: 'html' as const, content: draftHtml }
          const pdf = yield* serviceResult(s.browsers.artifactPdf(artifact, options))
          return {
            name: artifactFile(saved).name.replace(/\.[^.]+$/, '.pdf'),
            mime: 'application/pdf',
            data: pdf.toString('base64'),
          }
        }
        if (path === '/api/artifacts/png') {
          const { taskId, id, revision, width } = decode(
            artifactPngRequestSchema,
            yield* serviceResult(body(request, 4096)),
          )
          const artifact = s.artifacts.read(taskId, id, revision)
          const image = yield* serviceResult(s.browsers.artifactPng(artifact, width))
          return {
            name: artifactFile(artifact).name.replace(/\.[^.]+$/, '.png'),
            mime: 'image/png',
            data: image.toString('base64'),
          }
        }
        if (path === '/api/artifacts/snapshot') {
          const { taskId, id, revision } = decode(
            artifactReadSchema,
            yield* serviceResult(body(request, 4096)),
          )
          return yield* serviceResult(
            s.artifacts.snapshot(taskId, id, revision, (content) =>
              s.browsers.artifactSnapshot(content),
            ),
          )
        }
        if (path === '/api/artifacts/create' || path === '/api/artifacts/update') {
          if (!device.owner && !run)
            throw new HttpError(403, 'Artifacts are created by the thread’s agent')
          // JSON can escape each content byte as six characters; metadata stays small.
          const value = yield* serviceResult(body(request, ARTIFACT_MAX_BYTES * 6 + 128 * 1024))
          const input = path.endsWith('/create')
            ? decode(artifactCreateSchema, value)
            : decode(artifactUpdateSchema, value)
          return { artifact: yield* serviceResult(s.artifacts.write(input)) }
        }
        if (path === '/api/artifacts/list') {
          const { taskId } = decode(artifactScopeSchema, yield* serviceResult(body(request, 4096)))
          return yield* serviceResult({
            artifacts: s.artifacts.list(taskId),
            links: s.artifacts.links(taskId),
          })
        }
        if (path === '/api/artifacts/read' || path === '/api/artifacts/versions') {
          const { taskId, id, revision } = decode(
            artifactReadSchema,
            yield* serviceResult(body(request, 4096)),
          )
          return yield* serviceResult(
            path.endsWith('/read')
              ? { artifact: s.artifacts.read(taskId, id, revision) }
              : { versions: s.artifacts.versions(taskId, id) },
          )
        }
      }
      if (method === 'POST' && path === '/api/mcp-apps/ticket') {
        const { taskId, id } = decode(
          mutableStruct({ taskId: uuidSchema, id: uuidSchema }),
          yield* serviceResult(body(request, 4096)),
        )
        if (!s.mcpApps.read(taskId, id).connected)
          throw new HttpError(409, 'MCP App is disconnected')
        return { ticket: s.tickets.issue(token, `mcp-app:${id}`, taskId) }
      }
      if (method === 'POST' && path === '/api/mcp-apps/read') {
        const { taskId, id } = decode(
          mutableStruct({ taskId: uuidSchema, id: uuidSchema }),
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult({ app: s.mcpApps.read(taskId, id) })
      }
      if (method === 'POST' && path === '/api/retrieval/peers') {
        return s.retrievalPeers.register(device.id, yield* serviceResult(body(request, 256 * 1024)))
      }
      if (path.startsWith('/api/threads/state/') || path === '/api/threads/replica/read') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Thread archives require a paired human client')
        if (method === 'POST' && path === '/api/threads/replica/read') {
          const read = decode(threadReplicaReadSchema, yield* serviceResult(body(request, 4096)))
          return s.threadArchive.read(read.ownerRuntimeId, read.threadId, read.before)
        }
        throw new HttpError(
          410,
          'Thread mirroring has been retired. Connect to the owning computer.',
        )
      }
      if (method === 'GET' && path === '/api/state/status') return s.stateReplication.status()
      if (method === 'POST' && path === '/api/state/organizations') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Organization settings require a paired human client')
        const input = yield* serviceResult(body(request, STATE_MAX_EXCHANGE_BYTES))
        return s.stateReplication.exchangeOrganizations(input)
      }
      if (method === 'POST' && path === '/api/state/exchange') {
        const input = yield* serviceResult(body(request, STATE_MAX_EXCHANGE_BYTES))
        return yield* serviceResult(
          s.stateReplication.exchange(input).catch((error: unknown) => {
            if (error instanceof StateProtocolError) throw new HttpError(400, error.message)
            throw error
          }),
        )
      }
      if (method === 'POST' && (path === '/api/state/history' || path === '/api/state/restore')) {
        const input = decode(
          mutableStruct({
            key: maxValue(minValue(Schema.String, 1), 600),
            updatedAt: Schema.optional(Schema.Number),
            changeId: Schema.optional(maxValue(minValue(Schema.String, 1), 1000)),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        if (path === '/api/state/history')
          return s.store.publicValue(yield* serviceResult(s.stateReplication.history(input.key)))
        if (
          !Number.isSafeInteger(input.updatedAt) ||
          input.updatedAt === undefined ||
          input.updatedAt < 0 ||
          !input.changeId
        )
          throw new HttpError(400, 'Choose a valid shared state version')
        return s.store.publicValue(
          yield* serviceResult(
            s.stateReplication.restore(input.key, input.updatedAt, input.changeId),
          ),
        )
      }
      if (method === 'POST' && path === '/api/retrieval/host') return s.retrieval.status()
      if (method === 'POST' && path === '/api/scm/pulls/invalidate') {
        const input = decode(
          mutableStruct({ scope: pullPeerScopeSchema }),
          yield* serviceResult(body(request, 4096)),
        )
        s.retrieval.forgetPull(input.scope)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/scm/pulls/peer') {
        if (s.retrieval.status().enabled === false)
          throw new HttpError(
            409,
            'PR communication with paired computers is disabled on this computer',
          )
        return yield* serviceResult(
          s.pulls.servePeer(yield* serviceResult(body(request, 512 * 1024)), s.runtimeId),
        )
      }
      if (method === 'POST' && path === '/api/retrieval/read')
        return yield* serviceResult(
          serveRetrieval(s, yield* serviceResult(body(request, 512 * 1024))),
        )
      if (method === 'POST' && path === '/api/retrieval/invalidate') {
        const input = decode(
          mutableStruct({
            provider: retrievalRequestSchema.fields.provider,
            instance: retrievalRequestSchema.fields.instance,
            reader: retrievalRequestSchema.fields.reader,
          }),
          yield* serviceResult(body(request, 4096)),
        )
        s.retrieval.forget(input.provider, input.instance, input.reader)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/studio/peers') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Only paired human clients can register Studio computer access')
        const scope = requireStudioPeerRegistration(
          remoteAddress,
          s.preferences.get().enableStudioPeerRegistration,
        )
        const registration = yield* serviceResult(body(request, 256 * 1024))
        if (scope === 'local')
          studioPeers(s).register(device.id, registration, () => {
            s.devices.authenticate(token)
          })
        return s.retrievalPeers.registerStudio(device.id, registration, scope)
      }
      if (
        method === 'POST' &&
        [
          '/api/studio/tools',
          '/api/studio/forward',
          '/api/studio/forward-v2',
          '/api/studio/forward-v3',
        ].includes(path)
      ) {
        const input = decode(
          mutableStruct({
            taskId: idSchema,
            part: Schema.String,
            command: Schema.Unknown,
            runtimeId: Schema.optional(idSchema),
            policy: Schema.optional(studioForwardPolicySchema),
            caller: Schema.optional(studioThreadCallerSchema),
          }),
          yield* serviceResult(body(request)),
        )
        const authorize = () => {
          authenticateRuntimeOperation(s, token)
        }
        // Separate endpoint prevents older runtimes silently ignoring a forwarded permission ceiling.
        // v2 also guarantees retry-safe thread creation and explicit permission increases.
        if (path !== '/api/studio/tools') {
          if (input.runtimeId || input.part === 'ui')
            throw new HttpError(403, 'Forwarded Studio calls cannot target UI or another computer')
          return yield* serviceResult(
            studioTool(
              s,
              input.taskId,
              input.part,
              input.command,
              authorize,
              input.policy,
              path === '/api/studio/forward' ? undefined : input.caller,
            ),
          )
        }
        if (input.policy)
          throw new HttpError(400, 'Forwarding policies require the paired forwarding endpoint')
        if (input.part === 'ui') {
          requireLocalStudioUI(remoteAddress)
          if (input.runtimeId)
            throw new HttpError(403, 'Studio UI interaction stays on this machine')
        }
        return yield* serviceResult(
          routedStudioTool(
            s,
            input.taskId,
            input.part,
            input.command,
            input.runtimeId,
            authorize,
            run,
            run?.signal,
          ),
        )
      }
      if (method === 'POST' && path === '/api/studio/session') {
        requireLocalStudioUI(remoteAddress)
        const input = decode(studioUIPollSchema, yield* serviceResult(body(request, 256 * 1024)))
        return yield* runtimeOperation(async () => {
          const controller = new AbortController()
          const abort = () => controller.abort()
          request.once('aborted', abort)
          request.socket.once('close', abort)
          try {
            return await studioSessions(s).poll(
              device.id,
              input,
              () => {
                s.devices.authenticate(token)
              },
              controller.signal,
            )
          } finally {
            request.off('aborted', abort)
            request.socket.off('close', abort)
          }
        })
      }
      if (method === 'GET' && path === '/api/mutations/status')
        return {
          version: 1,
          acknowledgements: true,
          workspaceMutations: 1,
          attachmentUploads: 2,
          queueMutations: 1,
        }
      if (
        (receipted || request.headers['x-dovo-mutation-id'] === undefined) &&
        method === 'POST' &&
        path === '/api/tasks/list-action'
      )
        return taskListAction(s, device.id, yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/mutations/acknowledge') {
        const { ids } = decode(
          mutableStruct({ ids: maxValue(mutableArray(idSchema), 100) }),
          yield* serviceResult(body(request, 32 * 1024)),
        )
        s.mutations.acknowledge(device.id, ids)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/tasks/message-observations') {
        if (agentDeviceAccess) throw new HttpError(403, 'Check saved sends from a paired client.')
        const { messages } = decode(
          messageObservationsRequestSchema,
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return {
          runtimeInstanceId: s.instanceId,
          revision: s.store.version(),
          messages: messages.map(({ taskId, messageId }) => {
            const task = s.store.get().tasks.find((entry) => entry.id === taskId)
            const present =
              task &&
              (task.queue?.some((message) => message.id === messageId) ||
                s.store.taskMessage(taskId, messageId))
            if (present) return { taskId, messageId, state: 'present' }
            const removed = task
              ? !!s.store.taskSubmission(taskId, messageId)
              : s.store.wasTaskDeleted(taskId)
            return { taskId, messageId, state: removed ? 'removed' : 'unknown' }
          }),
        }
      }
      if (
        !receipted &&
        request.headers['x-dovo-mutation-id'] !== undefined &&
        !(method === 'PATCH' && path === '/api/workspace')
      ) {
        if (!recoverableMutation(path, method))
          throw new HttpError(400, 'This action does not support mutation recovery.')
        const id = decode(idSchema, request.headers['x-dovo-mutation-id'])
        const input = yield* serviceResult(body(request))
        const value = yield* serviceResult(
          s.mutations.execute(
            device.id,
            id,
            { method, path, input },
            () =>
              runClientEffect(
                route(request, url, addresses, internal, true, peer).pipe(
                  Effect.provideService(RuntimeServices, s),
                ),
              ),
            [
              '/api/tasks/message',
              '/api/tasks/steer',
              '/api/tasks/viewed',
              '/api/bots/create',
              '/api/bots/update',
              '/api/bots/lifecycle',
              '/api/bots/wakeup/upsert',
              '/api/bots/wakeup/delete',
              '/api/bots/wakeup/trigger',
              '/api/thread-actions/send',
              '/api/thread-actions/dismiss',
              '/api/runtime/preferences/save',
              '/api/agents/defaults/save',
              '/api/agents/settings/save',
              '/api/agents/settings/organization',
              '/api/agents/settings/sync',
              '/api/agents/setup/save',
              '/api/agents/title-settings/save',
              '/api/previews/browser/profiles/save',
            ].includes(path) ||
              (path === '/api/tasks/queue' &&
                typeof input === 'object' &&
                input !== null &&
                'action' in input &&
                input.action === 'duplicate') ||
              (method === 'PATCH' && path === '/api/workspace'),
          ),
        )
        return path === '/api/tasks/message' ||
          path.startsWith('/api/bots/') ||
          path.startsWith('/api/thread-actions/')
          ? threadStartReplay(s, value)
          : value
      }
      if (method === 'POST' && path === '/api/threads/metadata')
        throw new HttpError(
          410,
          'Edit this thread on its owning computer. Stored copies are recovery archives.',
        )
      if (method === 'POST' && path === '/api/mcp-apps/rpc') {
        const input = decode(mcpAppRpcSchema, yield* serviceResult(body(request, 256 * 1024)))
        const extension =
          input.method === 'tools/call' || input.method === 'ui/cancel'
            ? input.extension
            : undefined
        if (extension && agentDeviceAccess)
          throw new HttpError(403, 'Extension permissions require a paired human client.')
        return yield* serviceResult(
          s.mcpApps
            .action(
              input.taskId,
              input.id,
              input.requestId,
              input.method,
              input.params,
              () => {
                s.devices.authenticate(token)
                if (extension && input.method === 'tools/call')
                  s.studioExtensions.authorizeAppTools(
                    extension.id,
                    extension.contributionId,
                    input.taskId,
                    input.id,
                  )
              },
              extension && JSON.stringify([extension.id, extension.contributionId]),
            )
            .then((result) => ({ result })),
        )
      }
      if (method === 'POST' && path === '/api/devices/revoke-self') {
        if (device.owner) throw new HttpError(403, 'The host credential cannot revoke itself')
        s.devices.revoke(device.id)
        return yield* serviceResult({ ok: true })
      }
      // Untracked: the request carries the report text, and the started thread records it.
      if (method === 'POST' && path.startsWith('/api/problem-reports/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Problem reports are started from a paired human client.')
        return yield* problemReportRoute(
          s,
          path,
          yield* serviceResult(body(request, 4 * MAX_PROBLEM_REPORT_BYTES)),
        )
      }
      if (
        path !== '/api/activity' &&
        path !== '/api/tasks/viewed' &&
        method !== 'GET' &&
        !path.endsWith('/read') &&
        !path.endsWith('/overview') &&
        !path.endsWith('/detail')
      ) {
        trackRequest(
          request,
          s.activity,
          device.id,
          `${method} ${path}`,
          !path.startsWith('/api/memory/') &&
            !path.startsWith('/api/sharing/') &&
            !path.startsWith('/api/usage/hubs/') &&
            !path.endsWith('/enable-encrypted') &&
            !path.startsWith('/api/scm/project-transfer/') &&
            !path.startsWith('/api/scm/linear/key/') &&
            ![
              '/api/tasks/answer',
              '/api/notifications/answer',
              '/api/agents/mcp/test',
              '/api/agents/acp/authenticate',
              '/api/live-activities/register',
              '/api/notifications/register',
              '/api/attachments/upload',
              '/api/attachments/replace',
              '/api/attachments/recoverable-upload',
              '/api/attachments/recoverable-replace',
              '/api/attachments/abandon-upload',
              '/api/attachments/abandon-replace',
              '/api/scm/connections/save',
              '/api/scm/work/pipelines/action',
            ].includes(path),
        )
      }
      if (method === 'POST' && path.startsWith('/api/memory/')) {
        if (path.startsWith('/api/memory/bot-review/') && agentDeviceAccess)
          throw new HttpError(403, 'Memory review controls require a paired human client.')
        return yield* memoryRoute(request, path, device.owner || !!run)
      }
      if (method === 'POST' && path.startsWith('/api/thread-actions/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Thread actions are sent from a paired human client.')
        const input = yield* serviceResult(body(request, 256 * 1024))
        if (path === '/api/thread-actions/send')
          return yield* sendThreadActionEffect(s, input, () => {
            s.devices.authenticate(token)
          })
        if (path === '/api/thread-actions/review')
          return yield* runtimeOperation(() =>
            reviewThreadAction(s, input, () => {
              s.devices.authenticate(token)
            }),
          )
        if (path === '/api/thread-actions/dismiss')
          return yield* runtimeOperation(() => dismissThreadAction(s, input))
        throw new HttpError(404, 'Unknown thread action')
      }
      if (method === 'POST' && path.startsWith('/api/bots/'))
        return yield* botsRoute(request, path, agentDeviceAccess)
      if (method === 'GET' && path === '/api/notifications/status')
        return yield* serviceResult(s.pushNotifications.status(device.id))
      if (method === 'POST' && path === '/api/notifications/register')
        return yield* serviceResult(
          s.pushNotifications.register(device.id, yield* serviceResult(body(request))),
        )
      if (method === 'POST' && path === '/api/notifications/test')
        return yield* serviceResult(s.pushNotifications.test(device.id))
      if (method === 'POST' && path === '/api/notifications/remove') {
        s.pushNotifications.remove(device.id)
        return yield* serviceResult({ ok: true })
      }
      if (method === 'GET' && path === '/api/live-activities/status')
        return yield* serviceResult(s.liveActivities.status(device.id))
      if (method === 'POST' && path === '/api/live-activities/register')
        return yield* serviceResult(
          s.liveActivities.register(device.id, yield* serviceResult(body(request))),
        )
      if (method === 'POST' && path === '/api/live-activities/remove') {
        const { activityId } = decode(
          mutableStruct({
            activityId: idSchema,
          }),
          yield* serviceResult(body(request)),
        )
        s.liveActivities.remove(device.id, activityId)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/previews/devices') {
        const { taskId, hostId } = decode(
          mutableStruct({
            taskId: idSchema,
            hostId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        requirePreviewTask(taskId)
        return yield* serviceResult(s.deviceHosts.list(taskId, hostId, agentDeviceAccess))
      }
      if (method === 'POST' && path === '/api/previews/simulator/open') {
        const { taskId, id, hostId } = decode(
          mutableStruct({
            taskId: idSchema,
            id: maxValue(minValue(Schema.String, 1), 500),
            hostId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        requirePreviewTask(taskId)
        if (agentDeviceAccess) s.deviceHosts.assertAgentDevice(id, hostId)
        const result = yield* serviceResult(
          s.simulators.open(
            taskId,
            s.deviceHosts.deviceId(id, hostId),
            undefined,
            () => {
              authenticateRuntimeOperation(s, token)
              if (agentDeviceAccess) s.deviceHosts.assertAgentDevice(id, hostId)
            },
            run?.signal,
          ),
        )
        return yield* serviceResult({
          id: result.id,
          ticket: s.simulatorTickets.issue(token, result.id),
          host: hostname(),
          device: result.device,
          screenPoints: yield* serviceResult(s.simulators.screenPoints(result.id)),
        })
      }
      if (method === 'POST' && path === '/api/previews/simulator/close') {
        const { taskId, id, hostId } = decode(
          mutableStruct({
            taskId: idSchema,
            id: maxValue(minValue(Schema.String, 1), 500),
            hostId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        requirePreviewTask(taskId)
        if (agentDeviceAccess) s.deviceHosts.assertAgentDevice(id, hostId)
        yield* serviceResult(s.simulators.closeDevice(taskId, s.deviceHosts.deviceId(id, hostId)))
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/previews/simulator/input') {
        const { taskId, id, input } = decode(
          mutableStruct({ taskId: idSchema, id: idSchema, input: simulatorInputSchema }),
          yield* serviceResult(body(request)),
        )
        requirePreviewTask(taskId)
        if (agentDeviceAccess)
          yield* serviceResult(
            s.simulators.authorizeDevice(id, (deviceId) =>
              s.deviceHosts.assertAgentDevice(deviceId),
            ),
          )
        if (s.simulators.taskId(id) !== taskId)
          throw new HttpError(403, 'Simulator preview belongs to another task')
        yield* serviceResult(
          s.simulators.input(
            id,
            input,
            () => {
              authenticateRuntimeOperation(s, token)
              requirePreviewTask(taskId)
              if (s.simulators.taskId(id) !== taskId)
                throw new HttpError(403, 'Simulator preview belongs to another task')
            },
            run?.signal,
          ),
        )
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/previews/browser/profiles/read')
        return yield* serviceResult({
          profiles: s.preferences.get().browserProfiles,
          ...s.browsers.profileApplyStatus(),
        })
      if (method === 'POST' && path === '/api/previews/browser/profiles/apply') {
        const status = yield* serviceResult(s.browsers.applyProfiles())
        return yield* serviceResult({ profiles: s.preferences.get().browserProfiles, ...status })
      }
      if (method === 'POST' && path === '/api/previews/browser/profiles/save') {
        const { profiles, expected } = decode(
          browserProfilesSaveSchema,
          yield* serviceResult(body(request)),
        )
        if (
          expected &&
          JSON.stringify(expected) !== JSON.stringify(s.preferences.get().browserProfiles)
        )
          throw new HttpError(409, 'Browser profiles changed. Refresh the profiles and save again.')
        s.preferences.save({ browserProfiles: profiles })
        const status = yield* serviceResult(s.browsers.applyProfiles())
        return yield* serviceResult({ profiles: s.preferences.get().browserProfiles, ...status })
      }
      if (method === 'POST' && path === '/api/previews/browser/agent') {
        const { taskId, command } = decode(
          agentBrowserRequestSchema,
          yield* serviceResult(body(request)),
        )
        s.store.taskSummary(taskId)
        const authorize = () => {
          authenticateRuntimeOperation(s, token)
          s.store.taskSummary(taskId)
        }
        if (command.action === 'upload') {
          if (!run) throw new HttpError(403, 'Browser uploads require an active agent run')
          return yield* serviceResult(uploadAgentBrowserFiles(s, taskId, command, authorize, run))
        }
        if (command.action === 'save_download')
          return yield* serviceResult(saveAgentBrowserDownload(s, taskId, command, authorize))
        return yield* serviceResult(s.browsers.agentCommand(taskId, command, authorize))
      }
      if (method === 'POST' && path === '/api/previews/browser/local-preview/ticket') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Open local previews from a paired human client.')
        const input = yield* serviceResult(body(request, 8192))
        const { taskId, tabId, profileId = 'default' } = decode(remoteBrowserOpenSchema, input)
        const { origin } = decode(mutableStruct({ origin: maxValue(Schema.String, 200) }), input)
        if (taskId !== STUDIO_BROWSER_SCOPE) s.store.taskSummary(taskId)
        const resourceId = JSON.stringify(
          profileId === 'default' ? [taskId, tabId ?? null] : [taskId, tabId ?? null, profileId],
        )
        const verified = yield* runtimeOperation(() => s.browsers.localPreviewOrigin(resourceId))
        if (verified !== origin) throw new HttpError(409, 'The browser page changed.')
        s.devices.authenticate(token)
        return {
          ticket: s.tickets.issue(
            token,
            JSON.stringify(['local-preview', resourceId, origin]),
            taskId,
          ),
        }
      }
      if (method === 'POST' && path === '/api/previews/browser/open') {
        const {
          taskId,
          tabId,
          profileId = 'default',
          url,
        } = decode(remoteBrowserOpenSchema, yield* serviceResult(body(request)))
        if (taskId !== STUDIO_BROWSER_SCOPE) s.store.taskSummary(taskId)
        if (
          !(taskId === STUDIO_BROWSER_SCOPE && isPrivateBrowserProfile(profileId)) &&
          !s.preferences.get().browserProfiles.some((profile) => profile.id === profileId)
        )
          throw new HttpError(404, 'Browser profile is unavailable. Choose another profile.')
        const resourceId = JSON.stringify(
          profileId === 'default' ? [taskId, tabId ?? null] : [taskId, tabId ?? null, profileId],
        )
        const opened = yield* serviceResult(s.browsers.open(resourceId, taskId, profileId, url))
        return yield* serviceResult({
          ticket: s.browserTickets.issue(token, resourceId, taskId),
          tabId,
          profileId,
          host: hostname(),
          previousEndReason:
            opened && !isPrivateBrowserProfile(profileId)
              ? s.browsers.previousEndReason(resourceId)
              : undefined,
        })
      }
      if (
        method === 'POST' &&
        (path === '/api/previews/browser/element-snapshot' ||
          path === '/api/previews/browser/element-inspect')
      ) {
        const input = yield* serviceResult(body(request))
        const { taskId, tabId, profileId = 'default' } = decode(remoteBrowserOpenSchema, input)
        if (taskId !== STUDIO_BROWSER_SCOPE) s.store.taskSummary(taskId)
        const resourceId = JSON.stringify(
          profileId === 'default' ? [taskId, tabId ?? null] : [taskId, tabId ?? null, profileId],
        )
        return yield* serviceResult(
          s.browsers.element(
            resourceId,
            path.endsWith('/element-inspect')
              ? decode(browserElementPointSchema, input)
              : undefined,
          ),
        )
      }
      if (
        method === 'POST' &&
        (path === '/api/previews/browser/close' ||
          path === '/api/previews/browser/selection' ||
          path === '/api/previews/browser/activity')
      ) {
        const {
          taskId,
          tabId,
          profileId = 'default',
          whenIdle,
        } = decode(remoteBrowserCloseSchema, yield* serviceResult(body(request)))
        if (taskId !== STUDIO_BROWSER_SCOPE) s.store.taskSummary(taskId)
        const resourceId = JSON.stringify(
          profileId === 'default' ? [taskId, tabId ?? null] : [taskId, tabId ?? null, profileId],
        )
        if (path.endsWith('/activity')) {
          const active = yield* serviceResult(s.browsers.activeMedia(resourceId))
          return yield* serviceResult({ active })
        }
        if (path.endsWith('/selection'))
          return yield* serviceResult(s.browsers.selection(resourceId))
        const closed = yield* serviceResult(s.browsers.close(resourceId, 'requested', whenIdle))
        return yield* serviceResult({
          ok: true,
          ...(closed ? {} : { kept: true }),
        })
      }
      if (method === 'POST' && path === '/api/previews/action') {
        const input = decode(previewActionSchema, yield* serviceResult(body(request)))
        requirePreviewTask(input.taskId)
        return yield* serviceResult(
          s.deviceHosts.action(input, agentDeviceAccess, run?.signal, () => {
            if (run) authorizeRunRoute(s, token, method, path, input)
            else authenticateRuntimeOperation(s, token)
            requirePreviewTask(input.taskId)
          }),
        )
      }
      if (method === 'POST' && path === '/api/attachments/archive/list')
        return yield* serviceResult(
          listAttachmentArchive(
            s.attachments,
            decode(attachmentArchiveRequestSchema, yield* serviceResult(body(request, 8192))),
          ),
        )
      if (method === 'POST' && path === '/api/attachments/archive/read')
        return yield* serviceResult(
          readAttachmentArchive(
            s.attachments,
            decode(attachmentArchiveReadRequestSchema, yield* serviceResult(body(request, 8192))),
          ),
        )
      if (method === 'POST' && path === '/api/attachments/ocr') {
        const input = decode(attachmentOcrRequestSchema, yield* serviceResult(body(request, 8192)))
        return yield* runtimeOperation(async () => {
          const controller = new AbortController()
          const abort = () => controller.abort()
          request.once('aborted', abort)
          request.socket.once('close', abort)
          try {
            return await attachmentOcr(s, input, controller.signal)
          } finally {
            request.off('aborted', abort)
            request.socket.off('close', abort)
          }
        })
      }
      if (method === 'POST' && path === '/api/attachments/prepare')
        return s.attachments.prepare(yield* serviceResult(body(request, 8192)))
      if (method === 'POST' && path === '/api/attachments/reuse-draft') {
        const input = decode(
          mutableStruct({ taskId: idSchema, ids: attachmentIdsSchema, guard: Schema.String }),
          yield* serviceResult(body(request, 8192)),
        )
        return s.attachments.reuseInDraft(input.taskId, input.ids, input.guard)
      }
      if (method === 'POST' && path === '/api/attachments/replace')
        return yield* serviceResult(s.attachments.replace(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/attachments/upload')
        return yield* serviceResult(s.attachments.upload(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/attachments/recoverable-upload')
        return yield* serviceResult(
          s.attachments.uploadRecoverable(device.id, yield* serviceResult(body(request))),
        )
      if (method === 'POST' && path === '/api/attachments/recoverable-replace')
        return yield* serviceResult(
          s.attachments.uploadRecoverable(device.id, yield* serviceResult(body(request)), true),
        )
      if (
        method === 'POST' &&
        ['/api/attachments/abandon-upload', '/api/attachments/abandon-replace'].includes(path)
      ) {
        s.attachments.abandonUpload(
          device.id,
          yield* serviceResult(body(request)),
          path.endsWith('abandon-replace'),
        )
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/attachments/draft-guard') {
        const { taskId, expectedDraft } = decode(
          mutableStruct({
            taskId: idSchema,
            expectedDraft: Schema.optional(maxValue(Schema.String, 120000)),
          }),
          yield* serviceResult(body(request, 512 * 1024)),
        )
        if (expectedDraft !== undefined && s.store.taskSummary(taskId).draft !== expectedDraft)
          throw new HttpError(
            409,
            'The destination draft changed. Text was kept, but the image was not attached.',
          )
        return {
          guard: s.attachments.draftUploadGuard(taskId),
          guardedUploads: 1,
          draftCompared: expectedDraft !== undefined,
        }
      }
      if (method === 'POST' && path === '/api/attachments/commit-upload') {
        const { id, guard } = decode(
          mutableStruct({ id: uuidSchema, guard: Schema.String }),
          yield* serviceResult(body(request, 8192)),
        )
        return s.attachments.commitUploadToDraft(device.id, id, guard)
      }
      if (
        method === 'POST' &&
        [
          '/api/attachments/upload-receipt',
          '/api/attachments/upload-handled',
          '/api/attachments/acknowledge-upload',
          '/api/attachments/recover-to-draft',
        ].includes(path)
      ) {
        const { id } = decode(
          mutableStruct({ id: uuidSchema }),
          yield* serviceResult(body(request, 8192)),
        )
        if (path === '/api/attachments/upload-receipt')
          return {
            receipt: s.attachments.uploadReceipt(device.id, id),
            available: s.attachments.uploadAvailable(device.id, id),
          }
        if (path === '/api/attachments/upload-handled')
          return { handled: s.attachments.confirmUploadHandled(device.id, id) }
        if (path === '/api/attachments/recover-to-draft')
          return s.attachments.recoverUploadToDraft(device.id, id)
        s.attachments.acknowledgeUpload(device.id, id)
        return { ok: true }
      }
      if (
        method === 'POST' &&
        ['/api/attachments/read', '/api/attachments/remove'].includes(path)
      ) {
        const input = decode(
          mutableStruct({
            taskId: idSchema,
            id: uuidSchema,
            previewDocument: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        if (path.endsWith('/read')) {
          const result = yield* serviceResult(s.attachments.read(input.taskId, input.id))
          if (!input.previewDocument) return result
          const documentPreview = yield* serviceResult(attachmentDocumentPreview(result))
          return { ...result, documentPreview }
        }
        s.attachments.removeDraft(input.taskId, input.id)
        return yield* serviceResult({
          ok: true,
          revision: s.store.version(),
        })
      }
      if (method === 'GET' && path === '/api/repositories/trust-ledger') {
        const entries = s.store.get().repositories.flatMap((repo) => [
          ...(repo.approvedCommands ?? []).map((pattern) => ({
            id: `${repo.id}:command:${pattern}`,
            repositoryId: repo.id,
            repositoryName: repo.name,
            kind: 'command' as const,
            pattern,
          })),
          ...(repo.approvedWebRequests
            ? [
                {
                  id: `${repo.id}:web:*`,
                  repositoryId: repo.id,
                  repositoryName: repo.name,
                  kind: 'web' as const,
                  pattern: 'All web requests',
                },
              ]
            : []),
        ])
        return { entries }
      }
      if (method === 'POST' && path === '/api/repositories/trust-ledger/revoke') {
        if (agentDeviceAccess) throw new HttpError(403, 'Revoke trust rules from a paired client.')
        const input = decode(
          mutableStruct({
            repositoryId: minValue(Schema.String, 1),
            kind: Schema.Literals(['command', 'web']),
            pattern: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        s.store.update((workspace) => ({
          ...workspace,
          repositories: workspace.repositories.map((repo) => {
            if (repo.id !== input.repositoryId) return repo
            if (input.kind === 'command') {
              const next = (repo.approvedCommands ?? []).filter((item) => item !== input.pattern)
              return { ...repo, approvedCommands: next.length ? next : undefined }
            }
            return { ...repo, approvedWebRequests: undefined }
          }),
        }))
        return { ok: true, revision: s.store.version() }
      }
      if (method === 'GET' && path === '/api/fleet/delta') {
        const afterParam = Number(url.searchParams.get('after') ?? '0')
        const after = Number.isFinite(afterParam) && afterParam >= 0 ? Math.floor(afterParam) : 0
        return s.fleetDelta.since(after, s.runtimeId)
      }
      if (method === 'GET' && path === '/api/tasks/mcp-receipts') {
        const taskId = url.searchParams.get('taskId') ?? ''
        if (!taskId) throw new HttpError(400, 'taskId is required')
        return { taskId, receipts: s.mcpActionReceipts.listForTask(taskId) }
      }
      if (method === 'GET' && path === '/api/tasks/revision-checks') {
        const taskId = url.searchParams.get('taskId') ?? ''
        if (!taskId) throw new HttpError(400, 'taskId is required')
        return { taskId, checks: s.revisionChecks.listForTask(taskId) }
      }
      if (method === 'POST' && path === '/api/tasks/revision-checks') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            revision: minValue(Schema.String, 1),
            command: minValue(Schema.String, 1),
            status: Schema.Literals(['passed', 'failed']),
            exitCode: Schema.optional(Schema.Number),
            logRef: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        const recorded = s.revisionChecks.record(input.taskId, {
          revision: input.revision,
          command: input.command,
          status: input.status,
          exitCode: input.exitCode,
          logRef: input.logRef,
          verifiedAt: new Date().toISOString(),
        })
        const summary = s.revisionChecks.proofSummaryFor(input.taskId, input.revision)
        if (summary) {
          s.store.update((workspace) => ({
            ...workspace,
            tasks: workspace.tasks.map((task) =>
              task.id === input.taskId ? { ...task, proofSummary: summary } : task,
            ),
          }))
          s.fleetDelta.record({
            kind: 'task_updated',
            entityId: input.taskId,
            taskId: input.taskId,
            status: summary.status,
            summary: summary.label,
          })
        }
        return { check: recorded, proofSummary: summary }
      }
      if (method === 'POST' && path === '/api/tasks/claims-verify') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            text: Schema.String,
            revision: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 65536)),
        )
        const checks = s.revisionChecks.listForTask(input.taskId)
        return verifyClaimsAgainstChecks(input.text, input.revision, checks)
      }
      if (method === 'GET' && path === '/api/trust-ledger/precedents') {
        return { precedents: s.moonshots.listPrecedents(false) }
      }
      if (method === 'POST' && path === '/api/trust-ledger/precedents') {
        if (agentDeviceAccess) throw new HttpError(403, 'Save precedents from a paired client.')
        const input = decode(
          mutableStruct({
            category: Schema.Literals([
              'auth',
              'migration',
              'ci_cd',
              'infra',
              'lockfile',
              'security',
              'any',
            ]),
            weekday: Schema.optional(
              Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
            ),
            rationale: maxValue(minValue(Schema.String, 1), 300),
            source: Schema.Literals(['voice', 'desktop', 'mobile']),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        return { precedent: s.moonshots.addPrecedent(input) }
      }
      if (method === 'POST' && path === '/api/trust-ledger/precedents/revoke') {
        if (agentDeviceAccess) throw new HttpError(403, 'Revoke precedents from a paired client.')
        const input = decode(
          mutableStruct({ id: minValue(Schema.String, 1) }),
          yield* serviceResult(body(request, 4096)),
        )
        return { ok: s.moonshots.revokePrecedent(input.id) }
      }
      if (method === 'GET' && path === '/api/tasks/treaties') {
        return { treaties: s.moonshots.listTreaties() }
      }
      if (method === 'POST' && path === '/api/tasks/treaties') {
        const input = decode(
          mutableStruct({
            threadAId: minValue(Schema.String, 1),
            threadBId: minValue(Schema.String, 1),
            filePath: minValue(Schema.String, 1),
            threadAOwnedPaths: mutableArray(Schema.String),
            threadBOwnedPaths: mutableArray(Schema.String),
            summary: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return { treaty: s.moonshots.proposeTreaty(input) }
      }
      if (method === 'POST' && path === '/api/tasks/treaties/decide') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Sign or decline treaties from a paired client.')
        const input = decode(
          mutableStruct({
            id: minValue(Schema.String, 1),
            status: Schema.Literals(['signed', 'declined', 'held', 'violated']),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        const treaty = s.moonshots.updateTreatyStatus(input.id, input.status)
        if (!treaty) throw new HttpError(404, 'Treaty not found')
        return { treaty }
      }
      if (method === 'POST' && path === '/api/dev/race-gate') {
        if (agentDeviceAccess) throw new HttpError(403, 'Control race gates from a paired client.')
        const input = decode(
          mutableStruct({
            action: Schema.Literals(['create', 'hold', 'release', 'reset']),
            gateId: minValue(Schema.String, 1),
            resource: Schema.optional(Schema.String),
            requestId: Schema.optional(Schema.String),
            deviceId: Schema.optional(Schema.String),
            label: Schema.optional(Schema.String),
            releaseId: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        if (input.action === 'create')
          return { gate: s.moonshots.createGate(input.gateId, input.resource ?? 'resource') }
        if (input.action === 'hold') {
          if (!input.requestId || !input.deviceId)
            throw new HttpError(400, 'requestId and deviceId are required')
          const gate = s.moonshots.holdOnGate(input.gateId, {
            requestId: input.requestId,
            deviceId: input.deviceId,
            label: input.label ?? 'Request',
          })
          if (!gate) throw new HttpError(404, 'Race gate not found')
          return { gate }
        }
        if (input.action === 'release') {
          if (!input.requestId || !input.releaseId)
            throw new HttpError(400, 'requestId and releaseId are required')
          const gate = s.moonshots.releaseOnGate(input.gateId, input.requestId, input.releaseId)
          if (!gate) throw new HttpError(404, 'Race gate not found')
          return { gate }
        }
        const gate = s.moonshots.resetGate(input.gateId)
        if (!gate) throw new HttpError(404, 'Race gate not found')
        return { gate }
      }
      if (method === 'GET' && path === '/api/standup') {
        const workspace = s.store.publicWorkspace()
        const entries = buildBotStandup([
          {
            profile: {
              id: s.runtimeId,
              name: s.runtimeId,
              connection: { address: 'http://127.0.0.1:0', token: '00000000000000000000' },
            },
            connected: true,
            lastSeen: new Date().toISOString(),
            error: null,
            pulls: null,
            pullError: null,
            snapshot: {
              workspace,
              runs: s.jobs.list(),
            } as unknown as import('@dovo/protocol').RuntimeSnapshot,
          },
        ])
        return { entries }
      }
      if (method === 'GET' && path === '/api/analytics/model-scorecard') {
        const repositoryId = url.searchParams.get('repositoryId') || undefined
        return { scorecard: buildModelScorecard(s, repositoryId) }
      }
      if (method === 'POST' && path === '/api/tasks/empirical-experiment') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Run empirical experiments from a paired client.')
        return yield* serviceResult(
          runEmpiricalExperimentEndpoint(s, yield* serviceResult(body(request, 65536))),
        )
      }
      if (method === 'POST' && path === '/api/tasks/shadow-ci-fix') {
        const input = decode(
          mutableStruct({ taskId: minValue(Schema.String, 1) }),
          yield* serviceResult(body(request, 4096)),
        )
        return evaluateShadowCiEligibility(s, input.taskId)
      }
      if (method === 'GET' && path === '/api/devices/reservations') {
        return { reservations: s.deviceReservations.list() }
      }
      if (method === 'POST' && path === '/api/devices/reserve') {
        const input = decode(
          mutableStruct({
            deviceId: minValue(Schema.String, 1),
            taskId: minValue(Schema.String, 1),
            ttlMs: Schema.optional(
              Schema.Int.check(Schema.isBetween({ minimum: 5000, maximum: 3600000 })),
            ),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return {
          reservation: s.deviceReservations.reserve(input.deviceId, input.taskId, input.ttlMs),
        }
      }
      if (method === 'POST' && path === '/api/devices/release') {
        const input = decode(
          mutableStruct({
            deviceId: minValue(Schema.String, 1),
            taskId: minValue(Schema.String, 1),
            generation: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return {
          released: s.deviceReservations.release(input.deviceId, input.taskId, input.generation),
        }
      }
      if (method === 'POST' && path === '/api/tasks/shadow-replay') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run shadow replays from a paired client.')
        const input = decode(
          mutableStruct({
            baseUrl: minValue(Schema.String, 1),
            headUrl: minValue(Schema.String, 1),
            tape: mutableArray(
              mutableStruct({
                id: minValue(Schema.String, 1),
                method: Schema.Literals(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
                path: minValue(Schema.String, 1),
                body: Schema.optional(Schema.String),
              }),
            ),
          }),
          yield* serviceResult(body(request, 65536)),
        )
        return yield* serviceResult(runShadowReplay(input))
      }
      if (method === 'POST' && path === '/api/tasks/bisect') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run git bisect from a paired client.')
        const input = decode(
          mutableStruct({
            cwd: Schema.optional(minValue(Schema.String, 1)),
            goodRef: minValue(Schema.String, 1),
            badRef: minValue(Schema.String, 1),
            testCommand: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
        if (!repoCwd) throw new HttpError(400, 'No local git repository available for bisect')
        return yield* serviceResult(
          runAutonomousBisect({
            repoCwd,
            goodRef: input.goodRef,
            badRef: input.badRef,
            testCommand: input.testCommand,
          }),
        )
      }
      if (method === 'POST' && path === '/api/tasks/formal-guardrails') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            revision: minValue(Schema.String, 1),
            editedPaths: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return evaluateFormalGuardrails(
          input.editedPaths,
          input.revision,
          s.revisionChecks.listForTask(input.taskId),
        )
      }
      if (method === 'POST' && path === '/api/tasks/quantum-benchmark') {
        if (agentDeviceAccess) throw new HttpError(403, 'Run benchmarks from a paired client.')
        const input = decode(
          mutableStruct({
            candidates: mutableArray(
              mutableStruct({
                id: minValue(Schema.String, 1),
                label: minValue(Schema.String, 1),
                cwd: minValue(Schema.String, 1),
                benchmarkCommand: minValue(Schema.String, 1),
              }),
            ),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return { ranked: yield* serviceResult(runQuantumBenchmarks(input.candidates)) }
      }
      if (method === 'POST' && path === '/api/tasks/teleport-plan') {
        const input = decode(
          mutableStruct({
            taskId: minValue(Schema.String, 1),
            targetRuntimeId: minValue(Schema.String, 1),
            missingBlockCount: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return prepareThreadTeleport({
          taskId: input.taskId,
          sourceRuntimeId: s.runtimeId,
          targetRuntimeId: input.targetRuntimeId,
          missingBlockCount: input.missingBlockCount ?? 0,
        })
      }
      if (method === 'POST' && path === '/api/tasks/adversarial-review') {
        const input = decode(
          mutableStruct({
            branch: minValue(Schema.String, 1),
            changedFiles: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return { personas: buildAdversarialReviewPlan(input) }
      }
      if (method === 'POST' && path === '/api/devices/release-gate') {
        const input = decode(
          mutableStruct({
            targetRevision: minValue(Schema.String, 1),
            linuxTestRevision: Schema.optional(Schema.String),
            linuxPassed: Schema.Boolean,
            macSignedRevision: Schema.optional(Schema.String),
            macSigned: Schema.Boolean,
            deviceVerifiedRevision: Schema.optional(Schema.String),
            deviceVerified: Schema.Boolean,
            deviceLocked: Schema.Boolean,
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return evaluateDeviceReleaseGate(input)
      }
      if (method === 'POST' && path === '/api/vision/locate-components') {
        const input = decode(
          mutableStruct({
            cwd: Schema.optional(minValue(Schema.String, 1)),
            ocrLines: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
        if (!repoCwd) throw new HttpError(400, 'No local repository available')
        return {
          hits: yield* serviceResult(locateComponentsFromVisionOcr(repoCwd, input.ocrLines)),
        }
      }
      if (method === 'POST' && path === '/api/labs/infer-state-machine') {
        const input = decode(
          mutableStruct({
            samples: mutableArray(
              mutableStruct({ input: Schema.Number, output: Schema.Number, valid: Schema.Boolean }),
            ),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        return inferThresholdStateMachine(input.samples)
      }
      if (method === 'GET' && path === '/api/labs/chaos-suite') {
        return { scenarios: buildOvernightChaosSuite() }
      }
      if (method === 'POST' && path === '/api/labs/review-slice') {
        const input = decode(
          mutableStruct({
            imageDigest: minValue(Schema.String, 1),
            sqliteSnapshotSha256: minValue(Schema.String, 1),
            allowedMcpActions: mutableArray(Schema.String),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        return { slice: createRunnableReviewSlice(input) }
      }
      if (method === 'POST' && path === '/api/labs/tactile-remote') {
        const input = decode(
          mutableStruct({
            revision: minValue(Schema.String, 1),
            proofState: Schema.Literals(['passed', 'failed', 'missing', 'stale']),
            exactRevisionMatch: Schema.Boolean,
            canRollback: Schema.Boolean,
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return { controls: compileTactileRemote(input) }
      }
      if (method === 'POST' && path === '/api/tasks/shadow-ci-stage') {
        const input = decode(
          mutableStruct({ taskId: minValue(Schema.String, 1) }),
          yield* serviceResult(body(request, 4096)),
        )
        return prepareShadowCiFix(s, input.taskId)
      }
      if (method === 'POST' && path === '/api/previews/browser/rewind') {
        const input = decode(
          mutableStruct({
            action: Schema.Literals(['enable', 'inspect', 'clear']),
            tabId: minValue(Schema.String, 1),
            isPrivate: Schema.optional(Schema.Boolean),
            seq: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        if (input.action === 'enable')
          return s.browserLiveTools.enableRewind(input.tabId, input.isPrivate ?? false)
        if (input.action === 'clear') {
          s.browserLiveTools.clearRewind(input.tabId)
          return { ok: true }
        }
        return s.browserLiveTools.inspectRewind(input.tabId, input.seq)
      }
      if (method === 'POST' && path === '/api/previews/browser/handoff') {
        const input = decode(
          mutableStruct({
            sessionId: minValue(Schema.String, 1),
            targetDeviceId: minValue(Schema.String, 1),
            isPrivate: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return {
          lease: s.browserLiveTools.handoffSession(
            input.sessionId,
            input.targetDeviceId,
            input.isPrivate ?? false,
          ),
        }
      }
      if (method === 'POST' && path === '/api/previews/browser/response-fork') {
        const input = decode(
          mutableStruct({
            action: Schema.Literals(['create', 'hold', 'release']),
            scenarioId: minValue(Schema.String, 1),
            routePattern: Schema.optional(Schema.String),
            tabId: Schema.optional(Schema.String),
            rules: Schema.optional(
              mutableArray(
                mutableStruct({
                  tabId: minValue(Schema.String, 1),
                  routePattern: minValue(Schema.String, 1),
                  status: Schema.Number,
                  bodyJson: Schema.String,
                }),
              ),
            ),
          }),
          yield* serviceResult(body(request, 16384)),
        )
        if (input.action === 'create') {
          return {
            scenario: s.browserLiveTools.createForkScenario(
              input.scenarioId,
              input.routePattern ?? '/api/*',
              input.rules ?? [],
            ),
          }
        }
        if (!input.tabId) throw new HttpError(400, 'tabId is required')
        if (input.action === 'hold') {
          return { scenario: s.browserLiveTools.holdForkTab(input.scenarioId, input.tabId) }
        }
        return s.browserLiveTools.releaseForkTab(input.scenarioId, input.tabId)
      }
      if (method === 'GET' && path === '/api/previews/browser/region-bindings') {
        return { bindings: s.browserLiveTools.listRegionBindings() }
      }
      if (method === 'POST' && path === '/api/previews/browser/region-bindings') {
        const input = decode(
          mutableStruct({
            id: minValue(Schema.String, 1),
            url: minValue(Schema.String, 1),
            profileId: minValue(Schema.String, 1),
            isPrivate: Schema.Boolean,
            selector: minValue(Schema.String, 1),
            anchorText: minValue(Schema.String, 1),
            triggerContains: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        return {
          binding: s.browserLiveTools.upsertRegionBinding({ ...input, status: 'active' }),
        }
      }
      if (method === 'POST' && path === '/api/previews/browser/locate-edit') {
        const input = decode(
          mutableStruct({
            cwd: Schema.optional(minValue(Schema.String, 1)),
            url: minValue(Schema.String, 1),
            selector: minValue(Schema.String, 1),
            beforeText: minValue(Schema.String, 1),
            afterText: minValue(Schema.String, 1),
          }),
          yield* serviceResult(body(request, 8192)),
        )
        const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
        if (!repoCwd) throw new HttpError(400, 'No local repository available')
        return yield* serviceResult(
          s.browserLiveTools.locateLiveEditSource({
            repoCwd,
            url: input.url,
            selector: input.selector,
            beforeText: input.beforeText,
            afterText: input.afterText,
          }),
        )
      }
      if (method === 'POST' && path === '/api/tasks/race') {
        if (agentDeviceAccess) throw new HttpError(403, 'Start model races from a paired client.')
        return yield* serviceResult(startModelRace(s, yield* serviceResult(body(request))))
      }
      if (method === 'POST' && path === '/api/tasks/race/pick') {
        if (agentDeviceAccess) throw new HttpError(403, 'Pick race winners from a paired client.')
        return yield* serviceResult(pickModelRaceWinner(s, yield* serviceResult(body(request))))
      }
      if (method === 'POST' && path === '/api/tasks/files/location')
        return yield* serviceResult(taskFileLocation(s, yield* serviceResult(body(request, 8192))))
      if (method === 'POST' && path === '/api/tasks/files/open')
        return yield* serviceResult(openTaskFile(s, yield* serviceResult(body(request, 8192))))
      if (method === 'POST' && path === '/api/tasks/files/share')
        return yield* serviceResult(
          shareTaskFile(s, yield* serviceResult(body(request, 8192)), token),
        )
      if (method === 'POST' && path === '/api/tasks/visualizations/read')
        return yield* serviceResult(
          readTaskVisualization(s, yield* serviceResult(body(request, 8192))),
        )
      if (method === 'POST' && path === '/api/tasks/images/read')
        return yield* serviceResult(readTaskImage(s, yield* serviceResult(body(request, 8192))))
      if (method === 'POST' && path === '/api/activity') {
        const input = decode(
          mutableStruct({
            includeDetails: Schema.Boolean.pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => false)),
            ),
            query: maxValue(Schema.String, 500).pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => '')),
            ),
            kind: maxValue(Schema.String, 100).pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => '')),
            ),
            scope: maxValue(Schema.String, 200).pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => '')),
            ),
            offset: minValue(
              Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
                Schema.check(Schema.isInt()),
                Schema.check(
                  Schema.isBetween({
                    minimum: Number.MIN_SAFE_INTEGER,
                    maximum: Number.MAX_SAFE_INTEGER,
                  }),
                ),
              ),
              0,
            ).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 0))),
          }),
          yield* serviceResult(body(request)),
        )
        const activity = s.activity.list(input.query, input.kind, input.offset, input.scope)
        return yield* serviceResult(
          input.includeDetails
            ? activity
            : {
                events: compactActivityEvents(activity.events),
              },
        )
      }
      if (method === 'POST' && path === '/api/shortcuts/received') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            text: maxValue(Schema.String, 12000),
            title: maxValue(Schema.String, 200),
          }),
          yield* serviceResult(body(request)),
        )
        s.activity.add(
          'submission',
          device.id,
          'iOS Shortcut received',
          input,
          `shortcut:${input.id}`,
        )
        return yield* serviceResult({
          ok: true,
        })
      }
      const owner = () => {
        if (!device.owner) throw new HttpError(403, 'Only the runtime host can manage device trust')
      }
      const settledLimit = () => {
        const raw = url.searchParams.get('settled')
        if (raw === null) return undefined
        const limit = Number(raw)
        if (!Number.isInteger(limit) || limit < 1 || limit > 100000)
          throw new HttpError(400, 'Invalid settled summary limit')
        return limit
      }
      if (method === 'POST' && path === '/api/sync/ticket') {
        const format =
          url.searchParams.get('format') === '4' && url.searchParams.get('subscriptions') === 'live'
            ? url.searchParams.get('incremental') === '1'
              ? url.searchParams.get('files') === '1'
                ? '7'
                : '6'
              : '5'
            : url.searchParams.get('format')
        const tasks =
          format === '4' || format === '5' || format === '6' || format === '7'
            ? syncTasks(url)
            : undefined
        return {
          runtimeInstanceId: s.instanceId,
          ticket: s.tickets.issue(
            token,
            format === '7'
              ? 'runtime-sync-7'
              : format === '6'
                ? 'runtime-sync-6'
                : format === '5'
                  ? 'runtime-sync-5'
                  : format === '4'
                    ? 'runtime-sync-4'
                    : format === '3'
                      ? 'runtime-sync-3'
                      : format === '2'
                        ? 'runtime-sync-2'
                        : 'runtime-sync',
            undefined,
            tasks,
            url.searchParams.get('history') === 'paged',
            settledLimit(),
            !!tasks && url.searchParams.get('checkpoints') === 'metadata',
          ),
          // The initial resume always ends with an ordered heartbeat for its final cursor.
          resumeHeartbeat: true,
          ...(format === '4' || format === '5' || format === '6' || format === '7'
            ? { format: Number(format) }
            : {}),
        }
      }
      if (method === 'POST' && path === '/api/tasks/composer-history') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Composer history requires a paired human client')
        const input = decode(
          mutableStruct({ id: idSchema, before: Schema.optional(idSchema) }),
          yield* serviceResult(body(request, 4096)),
        )
        const page = s.store.composerHistory(input.id, input.before)
        if (!page)
          throw new HttpError(409, 'Reload this conversation before loading older messages')
        return page
      }
      if (method === 'POST' && path === '/api/tasks/history') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            before: Schema.optional(idSchema),
            recent: Schema.optional(
              mutableStruct({
                targetMessages: Schema.Int.check(
                  Schema.isBetween({ minimum: 1, maximum: recentConversationMessages }),
                ),
                historyRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
              }),
            ),
            checkpoints: Schema.optional(Schema.Literal('metadata')),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        if (
          input.recent &&
          (s.store.taskSummary(input.id).historyRevision ?? 0) !== input.recent.historyRevision
        )
          throw new HttpError(
            409,
            'Conversation changed. Wait for the latest snapshot, then reload history.',
          )
        const defer =
          input.checkpoints === 'metadata' ? deferConversationPageCheckpoints : undefined
        const rawPage = input.recent
          ? s.store.recentHistory(input.id, input.before, input.recent.targetMessages, defer)
          : s.store.historyPage(input.id, input.before)
        if (!rawPage)
          throw new HttpError(409, 'Reload this conversation before loading older messages')
        return !input.recent && defer ? defer(rawPage) : rawPage
      }
      if (method === 'POST' && path.startsWith('/api/sharing/')) {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client must manage sharing')
        const raw = yield* serviceResult(body(request, 16384))
        if (path === '/api/sharing/enable')
          return yield* serviceResult(
            s.sharedThreads.enable(decode(sharingWriterConfigSchema, raw), device.id),
          )
        const input = decode(
          mutableStruct({ taskId: idSchema, id: Schema.optional(uuidSchema) }),
          raw,
        )
        if (path === '/api/sharing/preview') return s.sharedThreads.preview(input.taskId)
        if (!input.id) throw new HttpError(400, 'Choose a shared thread')
        if (path === '/api/sharing/status') return s.sharedThreads.status(input.taskId, input.id)
        if (path === '/api/sharing/stop') return s.sharedThreads.stop(input.taskId, input.id)
        throw new HttpError(404, 'Unknown sharing action')
      }
      if (method === 'POST' && path === '/api/tasks/search') {
        const { query, id, before, scope } = decode(
          mutableStruct({
            query: maxValue(Schema.String, 500),
            id: Schema.optional(idSchema),
            before: Schema.optional(idSchema),
            scope: Schema.optional(taskSearchScopeSchema),
          }),
          yield* serviceResult(body(request, 32 * 1024)),
        )
        if (before !== undefined && !id)
          throw new HttpError(400, 'Choose one thread for paged search')
        return searchRuntimeHistory(s, query, id, before, scope)
      }
      if (method === 'GET' && path === '/api/snapshot') {
        return yield* runtimeSnapshot(
          s,
          device,
          url.searchParams.get('scope') === 'overview',
          url.searchParams.get('scope') === 'threads' ? syncTasks(url) : undefined,
          url.searchParams.get('history') === 'paged',
          settledLimit(),
          url.searchParams.get('checkpoints') === 'metadata',
        )
      }
      if (method === 'POST' && path === '/api/runtime/prepare-restart') {
        owner()
        return yield* serviceResult(
          s.tasks.prepareRestart(
            decode(
              mutableStruct({ resumeInterrupted: Schema.optional(Schema.Boolean) }),
              yield* serviceResult(body(request)),
            ).resumeInterrupted,
          ),
        )
      }
      if (method === 'POST' && path === '/api/runtime/crash/dismiss') {
        owner()
        clearLastCrash(s.db.name)
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/api/runtime/network/')) {
        owner()
        if (!s.network) throw new HttpError(404, 'This runtime has no separate external listener')
        if (!internal)
          throw new HttpError(403, 'Change the external listener from the local desktop app')
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.localAddress ?? ''))
          throw new HttpError(403, 'Change the external listener from the local desktop app')
        if (path === '/api/runtime/network/read') return yield* serviceResult(s.network.status())
        if (path === '/api/runtime/network/save') {
          const input = decode(
            mutableStruct({
              enabled: Schema.Boolean,
              host: Schema.String,
              port: Schema.Number,
            }),
            yield* serviceResult(body(request)),
          )
          return yield* serviceResult(s.network.set(input.host, input.port, input.enabled))
        }
      }
      if (path.startsWith('/api/runtime/desktop-update/')) {
        const action = path.slice('/api/runtime/desktop-update/'.length)
        if (method === 'GET' && action === 'status')
          return yield* serviceResult(desktopUpdate('status', undefined, true))
        if (method === 'POST' && (action === 'start' || action === 'restart')) {
          s.policy.require('updates')
          const input = decode(
            mutableStruct({
              version: maxValue(minValue(Schema.String, 1), 80),
              restartAfterDownload: Schema.optional(Schema.Boolean),
              resumeInterrupted: Schema.optional(Schema.Boolean),
            }),
            yield* serviceResult(body(request)),
          )
          if (input.version.includes('-')) s.policy.require('nightlyUpdates')
          return yield* serviceResult(
            desktopUpdate(
              action === 'start' ? 'download' : 'restart',
              input.version,
              true,
              input.restartAfterDownload,
              input.resumeInterrupted,
            ),
          )
        }
      }
      if (method === 'GET' && path === '/api/runtime/update/status')
        return yield* serviceResult(
          process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop'
            ? desktopUpdate('status')
            : serverUpdateStatus(),
        )
      if (
        method === 'POST' &&
        ['/api/runtime/update/start', '/api/runtime/update/restart'].includes(path)
      ) {
        s.policy.require('updates')
        const input = decode(
          mutableStruct({
            version: maxValue(minValue(Schema.String, 1), 80),
            restartAfterDownload: Schema.optional(Schema.Boolean),
            resumeInterrupted: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        if (input.version.includes('-')) s.policy.require('nightlyUpdates')
        if (
          !(
            process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop' &&
            input.resumeInterrupted !== undefined
          ) &&
          (s.store.publicWorkspace().tasks.some((task) => task.status === 'running') ||
            s.jobs.hasRunning())
        )
          throw new HttpError(
            409,
            'Finish running tasks and automations before updating this computer.',
          )
        if (process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop')
          return yield* serviceResult(
            desktopUpdate(
              path.endsWith('/restart') ? 'restart' : 'download',
              input.version,
              false,
              input.restartAfterDownload,
              input.resumeInterrupted,
            ),
          )
        if (path.endsWith('/restart'))
          throw new HttpError(409, 'Server updates restart automatically after installation')
        if (s.policy.document?.limits?.updates?.feedUrl)
          throw new HttpError(403, 'The managed update feed is not supported by the server updater')
        return yield* serviceResult(startServerUpdate(input.version))
      }
      if (method === 'POST' && path === '/api/runtime/cancel-restart') {
        owner()
        const input = decode(mutableStruct({ id: uuidSchema }), yield* serviceResult(body(request)))
        return yield* serviceResult(s.tasks.cancelRestart(input.id))
      }
      if (method === 'POST' && path === '/api/runtime/preferences/read')
        return yield* serviceResult(s.preferences.get())
      if (method === 'POST' && path === '/api/runtime/preferences/save') {
        const input = yield* serviceResult(body(request))
        if (
          agentDeviceAccess &&
          input &&
          typeof input === 'object' &&
          'enableStudioPeerRegistration' in input
        )
          throw new HttpError(403, 'Only paired human clients can change Studio computer access')
        if (
          agentDeviceAccess &&
          input &&
          typeof input === 'object' &&
          'unattendedSpendLimitUsd' in input
        )
          throw new HttpError(403, 'Only paired human clients can change the spend limit')
        if (input && typeof input === 'object' && 'memory' in input)
          throw new HttpError(400, 'Configure memory through its scope settings')
        const mutationId = request.headers['x-dovo-mutation-id']
        const settings = s.preferences.save(
          input,
          receipted && typeof mutationId === 'string'
            ? { deviceId: device.id, id: mutationId }
            : undefined,
        )
        // Turning the limit on starts every family counter at this moment.
        s.tasks.spendLimit?.limitUsd()
        const profileStatus =
          input && typeof input === 'object' && 'browserProfiles' in input
            ? yield* serviceResult(s.browsers.applyProfiles())
            : {}
        if (!settings.enableStudioPeerRegistration) s.retrievalPeers.revokeRemoteStudio()
        s.approvals.applyWebRules()
        s.artifacts.prune()
        if (!settings.enableRemoteDesktop) yield* serviceResult(s.remoteDesktop.stop())
        return yield* serviceResult({ ...settings, ...profileStatus })
      }
      if (method === 'POST' && path === '/api/commands/cua/action') {
        const input = decode(cuaActionRequest, yield* serviceResult(body(request)))
        return yield* serviceResult(cuaAction(input.path, input.action))
      }
      if (method === 'POST' && path === '/api/commands/cua/check') {
        const input = decode(cuaCheckRequest, yield* serviceResult(body(request)))
        return yield* serviceResult(checkCua(input.path))
      }
      if (method === 'POST' && path === '/api/commands/read')
        return yield* serviceResult({
          settings: s.commands.get(),
          defaultShell: defaultShell(),
        })
      if (method === 'POST' && path === '/api/commands/save') {
        const input = yield* serviceResult(body(request))
        const checked =
          input !== null && typeof input === 'object' && 'before' in input && 'after' in input
        return yield* serviceResult({
          settings: checked
            ? s.commands.saveChecked(input.before, input.after)
            : s.commands.save(input),
          defaultShell: defaultShell(),
        })
      }
      if (method === 'GET' && path === '/api/extensions')
        return yield* serviceResult({
          extensions: s.agents.host.list(),
        })
      if (method === 'POST' && path === '/api/workspace/import') {
        owner()
        const requireEmpty = () => {
          const current = s.store.get()
          if (
            current.agents.length ||
            current.tasks.length ||
            current.repositories.length ||
            current.automations.length ||
            current.jiraSources?.length
          )
            throw new HttpError(409, 'Runtime already has workspace data')
        }
        requireEmpty()
        const workspace = decode(workspaceSchema, yield* serviceResult(body(request)))
        if (workspace.tasks.some((task) => task.historyBefore || task.historyTotals))
          throw new HttpError(
            400,
            'A paged client snapshot is not a backup. Export the full workspace from its runtime before importing.',
          )
        const scratch = workspace.repositories.some((repo) => repo.id === SCRATCH_PROJECT_ID)
          ? yield* serviceResult(s.scratch.available())
          : undefined
        if (workspace.tasks.some((task) => task.repositoryId === SCRATCH_PROJECT_ID) && !scratch)
          throw new HttpError(409, 'Scratch threads cannot be restored in this Git checkout')
        // Body parsing and scratch discovery yield to other workspace mutations.
        requireEmpty()
        s.store.update(() => ({
          ...workspace,
          repositories: [
            ...workspace.repositories.filter(
              (repo) => repo.id !== SCRATCH_PROJECT_ID && repo.kind !== 'scratch',
            ),
            ...(scratch ? [scratch] : []),
          ],
        }))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'PATCH' && path === '/api/workspace') {
        const input = yield* serviceResult(body(request))
        const header = request.headers['x-dovo-mutation-id']
        const id = header === undefined ? undefined : decode(idSchema, header)
        // Settings and editor saves come from a paired person unless the client marked agent access.
        const routine =
          !!input && typeof input === 'object' && Reflect.get(input, 'collection') === 'automations'
        const actor = !routine
          ? undefined
          : agentDeviceAccess
            ? ({ kind: 'agent-device' } as const)
            : ({
                kind: 'person',
                deviceName: s.devices.list().find((entry) => entry.id === device.id)?.name,
              } as const)
        return yield* serviceResult(patchWorkspace(s, input, device.id, id, actor))
      }
      if (method === 'GET' && path === '/api/workspace/recovered-edits') {
        const cursor = url.searchParams.get('cursor') ?? undefined
        if (
          cursor !== undefined &&
          (!/^[1-9][0-9]*$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))
        )
          throw new HttpError(400, 'Invalid recovery cursor')
        return yield* serviceResult(s.store.recoveredEditsPage(cursor))
      }
      if (method === 'POST' && path === '/api/pair/code') {
        owner()
        const input = decode(
          mutableStruct({
            internet: Schema.optional(Schema.Boolean),
            relay: Schema.optional(peerRelayProviderSchema),
            autoApprove: Schema.Boolean.pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => false)),
            ),
          }),
          yield* serviceResult(body(request)),
        )
        const code = s.pairing.createCode(input.autoApprove)
        const peer = input.internet
          ? yield* serviceResult(s.peers.invitation(code.expiresAt, input.relay))
          : undefined
        return yield* serviceResult({
          ...code,
          ...(peer ? { peer } : {}),
          addresses: addresses(),
        })
      }
      if (method === 'POST' && path === '/api/runtime/connection-mode') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        const input = decode(
          mutableStruct({ consent: Schema.Literal(true), mode: runtimeConnectionModeSchema }),
          yield* serviceResult(body(request)),
        )
        return s.peers.setConnectionMode(input.mode)
      }
      if (method === 'POST' && path === '/api/runtime/relay') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        const input = decode(
          mutableStruct({ consent: Schema.Literal(true), config: Schema.NullOr(customTurnSchema) }),
          yield* serviceResult(body(request, 24_576)),
        )
        return s.peers.relay.set(input.config ?? undefined)
      }
      if (method === 'POST' && path === '/api/runtime/internet/remote-mcp') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        const input = decode(
          mutableStruct({ consent: Schema.Literal(true), enabled: Schema.Boolean }),
          yield* serviceResult(body(request, 4096)),
        )
        s.devices.authenticate(token)
        return s.peers.internet.setRemoteMcp(input.enabled)
      }
      if (method === 'POST' && path === '/api/runtime/internet') {
        owner()
        requireLocalStudioUI(remoteAddress)
        const input = decode(
          mutableStruct({
            enabled: Schema.Boolean,
            accountToken: Schema.optional(Schema.String),
            origin: Schema.optional(peerConfigSchema.fields.origin),
          }),
          yield* serviceResult(body(request)),
        )
        if (!input.enabled) return yield* serviceResult(s.peers.internet.disable())
        if (!input.accountToken || !/^[A-Za-z0-9_-]{43}$/.test(input.accountToken))
          throw new HttpError(400, 'Sign in to enable Dovo Connect')
        return yield* serviceResult(
          s.peers.internet.enable(input.accountToken, s.runtimeId, hostname(), input.origin),
        )
      }
      if (
        method === 'POST' &&
        (path === '/api/runtime/internet/setup' || path === '/api/runtime/internet/complete')
      ) {
        // Account-derived tunnels and agent runs cannot expand account access. A separate
        // pairing is trusted to grant access after explicit confirmation on that client.
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        if (path === '/api/runtime/internet/setup') {
          const input = decode(
            mutableStruct({
              session: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/))),
              consent: Schema.Literal(true),
              relay: Schema.Literal('dovo'),
              origin: Schema.optional(peerConfigSchema.fields.origin),
            }),
            yield* serviceResult(body(request, 4096)),
          )
          return s.peers.internet.prepareSetup(
            device.id,
            input.session,
            s.runtimeId,
            hostname(),
            input.origin,
          )
        }
        const input = decode(
          mutableStruct({
            id: uuidSchema,
            grant: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/))),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(
          s.peers.internet.completeSetup(device.id, input.id, input.grant, () => {
            s.devices.authenticate(token)
          }),
        )
      }
      if (method === 'POST' && path === '/api/runtime/peer/enable') {
        if (!peer?.claimed(device.id) && !s.peers.enabled(device.id))
          throw new HttpError(
            403,
            'Enable internet access by pairing with a QR code from the computer',
          )
        return yield* serviceResult(s.peers.enable(device.id, peer?.relay))
      }
      if (method === 'POST' && path === '/api/runtime/peer/upgrade/request') {
        const input = decode(
          mutableStruct({ relay: Schema.optional(Schema.Literals(['dovo', 'custom'])) }),
          yield* serviceResult(body(request)),
        )
        return s.peers.upgrades.request(device.id, input.relay)
      }
      if (method === 'POST' && path === '/api/runtime/peer/upgrade/approve') {
        owner()
        const input = decode(
          mutableStruct({ id: idSchema, allow: Schema.Boolean }),
          yield* serviceResult(body(request)),
        )
        s.peers.upgrades.approve(input.id, input.allow)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/runtime/peer/upgrade/claim') {
        const input = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        return yield* serviceResult(
          s.peers.upgrades.claim(
            device.id,
            input.id,
            (relay) => s.peers.enable(device.id, relay),
            () => s.peers.disable(device.id),
          ),
        )
      }
      if (method === 'POST' && path === '/api/runtime/peer/upgrade/cancel') {
        const input = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        if (s.peers.upgrades.cancel(device.id, input.id)) s.peers.disable(device.id)
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/runtime/peer/identity') {
        owner()
        return s.peers.relayIdentity()
      }
      if (method === 'POST' && path === '/api/runtime/peer/disable') {
        s.peers.disable(device.id)
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/pair/approve') {
        owner()
        const input = decode(
          mutableStruct({
            id: idSchema,
            allow: Schema.Boolean,
          }),
          yield* serviceResult(body(request)),
        )
        s.pairing.approve(input.id, input.allow)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (method === 'POST' && path === '/api/devices/revoke') {
        owner()
        const { id } = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        s.devices.revoke(id)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (
        method === 'POST' &&
        [
          '/api/usage/history/read',
          '/api/usage/prices/write',
          '/api/usage/storage/read',
          '/api/usage/storage/write',
          '/api/usage/storage/export',
        ].includes(path)
      )
        return yield* usageHistory(request, path)
      if (
        method === 'POST' &&
        ['/api/usage/hubs/read', '/api/usage/hubs/write', '/api/usage/hubs/remove'].includes(path)
      )
        return yield* usageHubs(request, path)
      if (method === 'POST' && path === '/api/usage/limits/read') return yield* usageLimits(request)
      if (
        method === 'POST' &&
        (path === '/api/usage/resets/read' || path === '/api/usage/resets/consume')
      )
        return yield* usageResets(request, path)
      if (
        path === '/api/approvals' ||
        path === '/api/notifications/answer' ||
        path.startsWith('/api/agents/') ||
        path.startsWith('/api/tasks/')
      )
        return yield* agentsRoute(request, path, !agentDeviceAccess)
      if (path === '/api/terminals' || path.startsWith('/api/terminals/'))
        return yield* terminalsRoute(request, path, token)
      if (path.startsWith('/api/dictation/')) return yield* dictationRoute(request, path, token)
      if (method === 'POST' && path === '/api/studio-extensions') {
        if (agentDeviceAccess) throw new HttpError(403, 'Extensions require a paired human client.')
        const command = decode(studioExtensionCommandSchema, yield* serviceResult(body(request)))
        return yield* runtimeOperation(() =>
          Promise.resolve(
            s.studioExtensions.command(command, () => {
              s.devices.authenticate(token)
            }),
          ),
        )
      }
      if (method === 'POST' && path === '/api/studio/source-policy') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Source permissions require a paired human client.')
        const input = decode(
          studioSourcePolicyRequestSchema,
          yield* serviceResult(body(request, 4096)),
        )
        const owner = input.owner === 'dashboard' ? s.dashboards : s.studioExtensions
        return yield* runtimeOperation(() =>
          owner.sourcePolicy(input, () => {
            s.devices.authenticate(token)
          }),
        )
      }
      if (path.startsWith('/api/dashboards/'))
        return yield* dashboardsRoute(request, path, token, agentDeviceAccess)
      if (path.startsWith('/api/jobs/'))
        return yield* jobsRoute(
          request,
          path,
          owner,
          agentDeviceAccess
            ? { kind: 'agent-device' }
            : {
                kind: 'person',
                deviceName: s.devices.list().find((entry) => entry.id === device.id)?.name,
              },
        )
      if (path.startsWith('/api/review/')) return yield* reviewRoute(request, path)
      if (path.startsWith('/api/scm/project-transfer/'))
        return yield* projectTransferRoute(request, path, device.id, token)
      if (
        method === 'POST' &&
        (path === '/api/scm/linear/issues/actions/read' || path === '/api/scm/linear/issues/action')
      ) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Manage Linear issues from a paired human client.')
        const hasProject = (id: string) =>
          s.store
            .get()
            .repositories.some((project) => project.id === id && project.kind !== 'scratch')
        const payload = yield* serviceResult(body(request, 64_000))
        if (path.endsWith('/read')) {
          const input = decode(linearIssueActionsQuerySchema, payload)
          return yield* runtimeOperation(() => s.linearSettings.issueActions(input, hasProject))
        }
        const input = decode(linearIssueActionSchema, payload)
        return yield* runtimeOperation(() =>
          s.linearSettings.issueActions(input, hasProject, input, () => {
            s.devices.authenticate(token)
          }),
        )
      }
      if (method === 'POST' && path === '/api/scm/linear/key/connections') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Manage Linear connections from a paired human client.')
        const command = decode(
          linearConnectionCommandSchema,
          yield* serviceResult(body(request, 4096)),
        )
        const result = yield* runtimeOperation(() =>
          s.linearSettings.configure(
            command,
            () =>
              new Set(
                s.store
                  .get()
                  .repositories.filter((project) => project.kind !== 'scratch')
                  .map((project) => project.id),
              ),
            () => s.devices.authenticate(token),
          ),
        )
        s.store.update((workspace) => workspace)
        return result
      }
      if (
        method === 'POST' &&
        (path === '/api/scm/linear/key/save' || path === '/api/scm/linear/key/remove')
      ) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Change the Linear key from a paired human client.')
        if (path.endsWith('/save')) {
          const input = yield* serviceResult(body(request, 4096))
          yield* runtimeOperation(() =>
            s.linearSettings.save(input, () => {
              s.devices.authenticate(token)
            }),
          )
        } else s.linearSettings.remove()
        s.store.update((workspace) => workspace)
        return { source: s.linearSettings.source() }
      }
      if (method === 'POST' && path === '/api/scm/pulls/comment-status') {
        const { submissionId } = decode(
          pullCommentSubmissionSchema,
          yield* serviceResult(body(request, 4096)),
        )
        return pullCommentStatus(s.mutations.status(device.id, pullCommentReceiptId(submissionId)))
      }
      if (method === 'POST' && path === '/api/scm/pulls/comment') {
        const input = yield* serviceResult(body(request))
        const submission =
          input && typeof input === 'object' && 'submissionId' in input
            ? decode(pullCommentSubmissionSchema, { submissionId: input.submissionId })
            : undefined
        // One press of Post creates at most one comment. A repeat returns the first outcome.
        if (submission)
          return yield* serviceResult(
            s.mutations.execute(
              device.id,
              pullCommentReceiptId(submission.submissionId),
              { method, path, input },
              () =>
                runClientEffect(
                  scmRoute(request, path).pipe(Effect.provideService(RuntimeServices, s)),
                ),
            ),
          )
      }
      if (path.startsWith('/api/scm/')) return yield* scmRoute(request, path)
      throw new HttpError(404, 'Endpoint not found')
    }),
  )
}

function syncTasks(url: URL) {
  return decode(
    mutableArray(idSchema).pipe(Schema.check(Schema.isMaxLength(8))),
    url.searchParams.getAll('task'),
  )
}
