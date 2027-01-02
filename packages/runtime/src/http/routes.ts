import { createHash } from 'node:crypto'
import { launcherEvidence } from './endpoints/launcher-evidence.js'
import {
  botWakeupToolInputSchema,
  botRoomMemberSchema,
  botRoomMessageSchema,
  externalSecretReferenceSchema,
  allowedExternalSenderSchema,
  externalExecutionModeSchema,
  localConnectorKindSchema,
  meshwareExternalRequestSchema,
  resolveScopedSettings,
  resolveTaskAgent,
  studioExtensionCommandSchema,
  studioSourcePolicyRequestSchema,
  syncTicketRequestSchema,
  taskCheckpointRequestSchema,
  type UsageRosterEntry,
} from '@dovo/protocol'
import { checkCodeAccess } from '../agent-tools/code-access.js'
import { visionTool } from '../vision/tool.js'
import { attachmentOcr, launcherOcr } from '../vision/attachment-ocr.js'
import {
  attachmentOcrRequestSchema,
  attachmentIdsSchema,
  taskSearchScopeSchema,
} from '@dovo/protocol'
import { databaseSpace } from '../storage/database-space.js'
import { conversationRead, conversationReadSchema } from '../agent-tools/conversation-read.js'
import { productHelp, productHelpSchema } from '../agent-tools/product-help.js'
import { proposeBotSkill } from '../agent-tools/bot-skills.js'
import { domainTools } from '../agent-tools/domain-tools.js'
import { mobileControlCommand, mobileControlPosts } from './endpoints/mobile-control-routes.js'
import { dispatchDomainTool } from './endpoints/domain-tool-routes.js'
import { agentToolsRoute, isAgentToolsRoute } from './endpoints/agent-tools-routes.js'
import { receiveWorkspaceBundle } from '../agent-tools/agent-primitives.js'
import { isLabsRoute, labsRoute } from './endpoints/labs-routes.js'
import { workflowTool } from '../agent-tools/workflows.js'
import { computerSettings, computerPaths } from './endpoints/computer-settings.js'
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
import { sharingWriterConfigSchema } from '@dovo/protocol'
import { threadReplicaReadSchema } from '@dovo/protocol'
import {
  remoteDesktopRequestSchema,
  remoteDesktopStreamTicketSchema,
  remoteDesktopUnlockSchema,
  sessionDesktopActionRequestSchema,
} from '@dovo/protocol'
import { serveRetrieval } from '../retrieval/host.js'
import { retrievalRequestSchema } from '../retrieval/request.js'
import { pullPeerScopeSchema } from '../retrieval/pulls.js'
import { requireLocalStudioUI, requireStudioPeerRegistration } from '../studio/local-ui.js'
import { studioTool } from '../studio/tools.js'
import { studioPeers, routedStudioTool } from '../studio/peers.js'
import { crewContextSchema } from '../storage/directors.js'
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
import { botItemsRoute } from './endpoints/bot-items-routes.js'
import { botSuggestionsRoute } from './endpoints/bot-suggestions-routes.js'
import { mcpGatewayRoute } from './endpoints/mcp-gateway-routes.js'
import { isRuntimeNetworkPath, runtimeNetworkRoute } from './endpoints/runtime-network-routes.js'
import { leapfrogRoute } from './endpoints/leapfrog-routes.js'
import { botIntelRoute } from './endpoints/bot-intel-routes.js'
import { tierFeaturesRoute } from './endpoints/tier-routes.js'
import { createRound2Route, isRound2Route } from './endpoints/round2-routes.js'
import { createRound34Route, isRound34Route } from './endpoints/round3-4-routes.js'
import { createCompetitiveRoute, isCompetitiveRoute } from './endpoints/competitive-routes.js'
import {
  createDailyErgonomicsRoute,
  isDailyErgonomicsRoute,
} from './endpoints/daily-ergonomics-routes.js'
import { createT3FeaturesRoute, isT3FeatureRoute } from './endpoints/t3-features-routes.js'
import { evaluatePreviewProxyAccess } from '@dovo/protocol'
import {
  discoverLocalBrowserProfiles,
  readLocalChromiumCookies,
} from '../previews/browser-cookie-import.js'
import { join } from 'node:path'
import {
  linkDovoSharedDirectories,
  loadDovoRepoConfig,
} from '../scm/repositories/repo-config-store.js'
import { planAlignedWorktreeRollback } from '@dovo/protocol'
import { runAutomationPrecheck } from '../jobs/precheck-runner.js'
import { dispatchBotRoomPost } from '../agents/tasks/bot-room-fanout.js'
import { processInboundExternalEvent } from '../connectors/local-connector-runners.js'
import { commitWorkspaceMigration, scanWorkspaceMigration } from '../migration/importers.js'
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
  linearIssueCreateSchema,
} from '@dovo/protocol'
import { viewerControl } from '../previews/viewer-control.js'
import { agentBrowserRequestSchema } from '../previews/agent-browser.js'
import { runBrowserBatch } from '../previews/agent-browser-batch.js'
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
import {
  lockedUseApproveRequestSchema,
  lockedUseCreateChallengeRequestSchema,
  lockedUseDenyRequestSchema,
  lockedUseEnrollRequestSchema,
  lockedUseRevokeRequestSchema,
  lockedUseUnenrollRequestSchema,
} from '@dovo/protocol'
import { isIP } from 'node:net'
import { pullRequestWatchRequestSchema } from '../scm/tasks/pull-request-watch.js'
import { checkCua, cuaAction, syncCuaDaemonForSettings } from '../computer-use/cua.js'
import { brokerExchange } from '../computer-use/computer-use-broker.js'
import { subagentsRoute } from './endpoints/subagents-routes.js'
import { artifactsRoute } from './endpoints/artifacts-routes.js'
import { compactActivityEvents } from '@dovo/protocol'
import { recoverableMutation } from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { mcpAppRpcSchema, MAX_PROBLEM_REPORT_BYTES, ARTIFACT_MAX_BYTES } from '@dovo/protocol'
import { mutableArray } from '@dovo/protocol'
import { fleetOverview } from './support/fleet-overview.js'
import { runtimeSnapshot } from './support/runtime-snapshot.js'
import { deferConversationPageCheckpoints } from './support/checkpoint-previews.js'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { usageHistory } from './endpoints/usage-history.js'
import { usageLimits } from './endpoints/usage-limits.js'
import { usageResets } from './endpoints/usage-resets.js'
import { PAIRING_PROTOCOL_VERSION, RUNTIME_PROTOCOL_VERSION } from '@dovo/protocol'
import { routeProgram, serviceResult } from './support/effect.js'
import { recentConversationMessages, uuidSchema } from '@dovo/protocol'
import { mutableStruct } from '@dovo/protocol'
import { minValue, maxValue, decode } from '@dovo/protocol'
import {
  previewActionSchema,
  browserProfilesSaveSchema,
  diffBrowserProfilesToShared,
  emptySharedBrowserProfiles,
  randomUUID,
  previewTunnelTicketRequestSchema,
  remoteBrowserOpenSchema,
  remoteBrowserCloseSchema,
  remoteBrowserFindSchema,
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
import { captainsRoute, isCaptainsRoute } from './endpoints/captains-routes.js'
import { botPluginCommand, botPluginToolSchema } from '../agents/plugins/bot-plugins.js'
import { terminalsRoute } from './endpoints/terminals-routes.js'
import { jobsRoute } from './endpoints/jobs-routes.js'
import { dashboardsRoute } from './endpoints/dashboards-routes.js'
import { briefsRoute } from './endpoints/briefs-routes.js'
import { AGENT_BRIEF_READ_ACTIONS, agentBriefCommandSchema } from '@dovo/protocol'
import {
  agentDashboardAction,
  agentDashboardCommand,
  agentDashboardReadActions,
} from '../dashboards/agent-command.js'
import { scmRoute } from './endpoints/scm-routes.js'
import { projectTransferRoute } from './endpoints/project-transfer-routes.js'
import type { IncomingMessage } from 'node:http'
import { Schema, Effect, Exit } from 'effect'
import { peerRelayProviderSchema, providerSchema } from '@dovo/protocol'
import { workspaceSchema } from '@dovo/protocol'
import { RuntimeServices } from '../runtime-services.js'
import { HttpError, runtimeOperation, type RuntimeFailure } from '../errors.js'
import type { PeerOrigin } from './peer-connections.js'
import { body } from './support/body.js'
import { hashSecret, equalSecret } from '../auth/devices.js'
import { clearLastCrash } from '../storage/last-crash.js'
import { StateProtocolError, STATE_MAX_EXCHANGE_BYTES } from '@dovo/durable-connections'
import {
  authorizePeer,
  parseSignedWebhookField,
  preserveOmittedCommandFields,
} from './support/route-guards.js'
const idSchema = maxValue(minValue(Schema.String, 1), 200)
const roomMembers = mutableArray(
  mutableStruct({
    runtimeId: botRoomMemberSchema.fields.runtimeId,
    botId: botRoomMemberSchema.fields.botId,
    displayName: botRoomMemberSchema.fields.displayName,
  }),
)
// Unauthenticated routes read at most what they need before any credential is checked.
const PAIRING_BODY_LIMIT = 4 * 1024
// A webhook payload is copied into the run record and the task's first message.
const WEBHOOK_BODY_LIMIT = 256 * 1024
export function route(
  request: IncomingMessage,
  url: URL,
  addresses: () => { name: string; address: string }[] = () => [],
  internal = false,
  receipted = false,
  peer?: PeerOrigin,
  progress?: (text: string) => void,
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
      if (method === 'GET' && path === '/health') {
        const base = {
          ok: true,
          service: 'dovo-runtime',
          version: 1,
          runtimeId: s.runtimeId,
        }
        if (url.searchParams.get('detail') === '1' && token) {
          const authDevice = s.devices.authenticate(token)
          if (authDevice?.owner) {
            return yield* serviceResult({
              ...base,
              detail: {
                uptimeSeconds: Math.floor(process.uptime()),
                activeRuns: s.store
                  .publicWorkspace()
                  .tasks.filter((entry) => entry.status === 'running' || Boolean(entry.activeRunId))
                  .length,
                pendingApprovals: s.approvals.list().length,
                pendingQuestions: s.questions.list().length,
                activeTerminals: s.terminals.list().filter((entry) => !entry.exited).length,
                ready: true,
              },
            })
          }
        }
        return yield* serviceResult(base)
      }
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
      const browserOpenToken = request.headers['x-dovo-browser-open-token']
      if (
        method === 'POST' &&
        path === '/api/terminals/browser-open' &&
        typeof browserOpenToken === 'string' &&
        browserOpenToken.length > 0
      ) {
        const raw = yield* serviceResult(body(request))
        const payload =
          raw && typeof raw === 'object' ? (raw as { terminalId?: unknown; url?: unknown }) : {}
        const terminalId = typeof payload.terminalId === 'string' ? payload.terminalId : ''
        const url = typeof payload.url === 'string' ? payload.url : ''
        const verified = s.terminalBrowserOpen.verifyTerminalToken(terminalId, browserOpenToken)
        if (!verified) throw new HttpError(401, 'Invalid terminal browser-open token.')
        const routed = s.terminalBrowserOpen.record({
          terminalId: verified.terminalId,
          taskId: verified.taskId,
          rawUrl: url,
          hasBrowserWorkspace: true,
        })
        if (routed.route === 'reject') {
          throw new HttpError(400, `Blocked terminal URL (${routed.reason ?? 'invalid'}).`)
        }
        return routed
      }
      const segments = path.split('/').filter(Boolean)
      if (
        method === 'POST' &&
        ((segments[0] === 'webhooks' && segments[1] === 'bot' && segments.length === 3) ||
          (segments[0] === 'api' &&
            segments[1] === 'webhooks' &&
            segments[2] === 'bot' &&
            segments.length === 4))
      ) {
        const hookId = segments.at(-1)!
        const botId = s.externalTrust.getWebhookBotId(hookId)
        if (!botId) throw new HttpError(404, 'Signed Bot webhook not found.')
        const chunks: Buffer[] = []
        let totalBytes = 0
        yield* serviceResult(
          new Promise<void>((resolve, reject) => {
            request.on('data', (chunk: Buffer) => {
              totalBytes += chunk.length
              if (totalBytes > WEBHOOK_BODY_LIMIT) {
                reject(new HttpError(413, 'Webhook payload too large.'))
                return
              }
              chunks.push(chunk)
            })
            request.on('end', () => resolve())
            request.on('error', reject)
          }),
        )
        const rawBody = Buffer.concat(chunks).toString('utf8')
        const verified = s.externalTrust.verifySignedWebhookDeliveryDetailed({
          botId,
          hookId,
          timestampHeader: request.headers['x-dovo-timestamp'] as string | undefined,
          signatureHeader:
            (request.headers['x-dovo-signature-256'] as string | undefined) ??
            (request.headers['x-dovo-signature'] as string | undefined),
          nonceHeader:
            (request.headers['x-dovo-delivery-id'] as string | undefined) ??
            (request.headers['x-dovo-delivery'] as string | undefined),
          rawBody,
        })
        if (!verified.ok) {
          if (verified.status === 401 || verified.status === 409) {
            s.externalTrust.recordWebhookDeadLetter({
              hookId,
              botId,
              statusCode: verified.status,
              reason: verified.error,
              rawBody,
            })
          }
          throw new HttpError(verified.status, verified.error)
        }
        let parsed: Record<string, unknown> | undefined
        let plainText = false
        if (rawBody.trim()) {
          try {
            const decoded: unknown = JSON.parse(rawBody)
            if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
              parsed = decoded as Record<string, unknown>
            }
          } catch {
            plainText = true
          }
        }
        const senderId = parseSignedWebhookField(
          parsed?.senderId,
          parsed?.sender,
          `webhook:${hookId}`,
          'senderId',
        )
        if (!senderId.trim()) {
          s.externalTrust.recordWebhookDeadLetter({
            hookId,
            botId,
            statusCode: 400,
            reason: 'Signed webhook senderId cannot be blank.',
            rawBody,
          })
          throw new HttpError(400, 'Signed webhook senderId cannot be blank.')
        }
        const senderName = parseSignedWebhookField(
          parsed?.senderName,
          parsed?.author,
          'Signed Webhook',
          'senderName',
        )
        const text =
          typeof parsed?.text === 'string'
            ? parsed.text
            : typeof parsed?.message === 'string'
              ? parsed.message
              : plainText
                ? rawBody
                : rawBody.slice(0, 8000)
        try {
          const handled = processInboundExternalEvent(s, {
            botId,
            connector: 'signed-webhook',
            senderId,
            senderName,
            text,
            sourceLabel: hookId,
            webhookDeliveryId: verified.deliveryId,
          })
          return yield* serviceResult({
            ok: true,
            deliveryId: verified.deliveryId,
            accepted: true,
            usedSecondaryKey: verified.usedSecondaryKey,
            ...handled,
          })
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : String(cause)
          s.externalTrust.recordWebhookDeadLetter({
            hookId,
            botId,
            statusCode: cause instanceof HttpError ? cause.status : 500,
            reason: message,
            rawBody,
          })
          throw cause
        }
      }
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
        ) {
          if (flow) s.jobs.recordDelivery(id, 'paused')
          throw new HttpError(409, 'Webhook automation is disabled')
        }
        trackRequest(request, s.activity, id, 'Webhook received')
        const payload = yield* serviceResult(body(request, WEBHOOK_BODY_LIMIT))
        const key = decode(idSchema, request.headers['x-idempotency-key'])
        return yield* serviceResult({
          id: s.jobs.startWebhook(id, key, payload),
        })
      }
      if (
        method === 'POST' &&
        (path === '/api/commands/cua/broker' || path === '/api/commands/cua/bot')
      ) {
        const normalizedRemote = remoteAddress?.toLowerCase()
        const ipv4Remote = normalizedRemote?.replace(/^::ffff:/, '')
        const loopback =
          !peer &&
          (normalizedRemote === '::1' ||
            (ipv4Remote !== undefined && isIP(ipv4Remote) === 4 && ipv4Remote.startsWith('127.')))
        if (!loopback) throw new HttpError(403, 'Computer use broker is loopback-only.')
        if (!token) throw new HttpError(401, 'Missing computer use turn token.')
        const input = yield* serviceResult(body(request, 64 * 1024))
        if (path === '/api/commands/cua/bot') {
          const call = decode(
            mutableStruct({ method: Schema.String, params: Schema.optional(Schema.Unknown) }),
            input,
          )
          return {
            result: yield* serviceResult(
              s.computerUseBroker.botDesktops.rpc(token, call.method, call.params),
            ),
          }
        }
        return yield* serviceResult(
          brokerExchange(s.computerUseBroker, token, input).catch((error: unknown) => {
            if (error instanceof HttpError) throw error
            const message = error instanceof Error ? error.message : String(error)
            if (message === 'Invalid turn token') throw new HttpError(401, message)
            if (message === 'Invalid broker request' || message === 'Invalid broker action')
              throw new HttpError(400, message)
            if (message === 'Computer use authorization ended') throw new HttpError(409, message)
            throw error
          }),
        )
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
      if (method === 'POST' && path === '/api/briefs/external/command') {
        const grant = s.briefs.store.authenticateGrant(token)
        if (!grant) {
          throw new HttpError(401, 'Valid per-Brief external grant token required.')
        }
        const input = decode(
          Schema.Struct({ command: agentBriefCommandSchema }),
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return s.briefs.executeAgentCommand(input.command, {
          boundBriefId: grant.briefId,
          readOnly: false,
          actorLabel: `external:${grant.label}`,
        })
      }
      if (method === 'POST' && path === '/api/meshware/external') {
        const grant = s.meshwareFabric.authenticatePeerGrant(token)
        const input = decode(
          meshwareExternalRequestSchema,
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return yield* serviceResult(s.meshwareFabric.handleExternalRequest(grant, input))
      }
      const device = run ? { id: `run:${run.runId}`, owner: false } : s.devices.authenticate(token)
      if (
        s.peers.internet.contains(device.id) &&
        (!peer || !s.peers.internet.authorized(device.id))
      )
        throw new HttpError(403, 'Account access requires an authorized Dovo Connect tunnel')
      if (method === 'POST' && path === '/api/session-desktops/list') {
        const capabilities = yield* serviceResult(s.sessionDesktops.refreshCapabilities())
        return {
          ok: true,
          capabilities,
          desktops: s.sessionDesktops.list(),
        }
      }
      if (method === 'POST' && path === '/api/session-desktops/action') {
        const input = decode(
          sessionDesktopActionRequestSchema,
          yield* serviceResult(body(request, 65_536)),
        )
        const isAgentCaller = Boolean(run || request.headers['x-dovo-agent-access'] === '1')
        if (
          isAgentCaller &&
          (input.action === 'takeover' || input.action === 'handback' || input.action === 'resume')
        ) {
          throw new HttpError(
            403,
            'Session desktop takeover, handback, and resume are available only to paired human clients.',
          )
        }
        const capabilities = yield* serviceResult(s.sessionDesktops.refreshCapabilities())
        if (input.action === 'status') {
          return { ok: true, capabilities, desktop: s.sessionDesktops.status(input.taskId) }
        }
        if (input.action === 'allocate') {
          const desktop = yield* serviceResult(
            s.sessionDesktops.ensure(input.taskId, { resolution: input.resolution }),
          )
          return { ok: true, capabilities: s.sessionDesktops.capabilities(), desktop }
        }
        if (input.action === 'release') {
          const activeViewer = s.remoteDesktop.status()
          if (activeViewer?.taskId === input.taskId) {
            yield* serviceResult(s.remoteDesktop.stop())
          }
          yield* serviceResult(s.browsers.closeTask(input.taskId).catch(() => {}))
          yield* serviceResult(
            s.sessionDesktops.release(input.taskId, {
              reason: input.reason ?? 'manual-release',
            }),
          )
          return {
            ok: true,
            capabilities: s.sessionDesktops.capabilities(),
            desktop: s.sessionDesktops.status(input.taskId),
          }
        }
        if (input.action === 'takeover') {
          const desktop = yield* serviceResult(
            s.sessionDesktops.takeover(input.taskId, input.reason),
          )
          return { ok: true, capabilities: s.sessionDesktops.capabilities(), desktop }
        }
        if (input.action === 'handback') {
          const desktop = s.sessionDesktops.handback(input.taskId)
          return { ok: true, capabilities, desktop }
        }
        if (input.action === 'pause') {
          const desktop = s.sessionDesktops.pause(input.taskId, 'manual', input.reason)
          return { ok: true, capabilities, desktop }
        }
        if (input.action === 'resume') {
          const desktop = s.sessionDesktops.resume(input.taskId)
          return { ok: true, capabilities, desktop }
        }
        if (input.action === 'extend') {
          const desktop = s.sessionDesktops.extend(input.taskId, input.extraMinutes)
          return { ok: true, capabilities, desktop }
        }
      }
      if (
        method === 'POST' &&
        (path === '/api/remote-desktop' ||
          path === '/api/remote-desktop/unlock-ticket' ||
          path === '/api/remote-desktop/stream-ticket')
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
        if (path === '/api/remote-desktop/stream-ticket') {
          const { id } = decode(
            remoteDesktopStreamTicketSchema,
            yield* serviceResult(body(request, 4096)),
          )
          s.remoteDesktop.authorizeStream(id, device.id, () => s.devices.authenticate(token))
          return { ticket: s.tickets.issue(token, `remote-desktop-stream:${id}`) }
        }
        const input = decode(
          remoteDesktopRequestSchema,
          yield* serviceResult(body(request, 128 * 1024)),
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
      if (method === 'POST' && computerPaths.has(path)) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Computer settings require a paired human client.')
        const limit = path.endsWith('/archive-inspect')
          ? 45 * 1024 * 1024
          : path.endsWith('/desktop/files')
            ? 23 * 1024 * 1024
            : 512 * 1024
        const value = yield* serviceResult(body(request, limit))
        s.devices.authenticate(token)
        return yield* serviceResult(computerSettings(s, path, value, device.id))
      }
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
      if (method === 'POST' && path === '/api/tasks/secure-secrets') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Storing pasted secrets requires a paired human client.')
        const input = decode(
          mutableStruct({
            taskId: idSchema,
            secrets: mutableArray(
              mutableStruct({
                name: Schema.String,
                value: Schema.String,
              }),
            ),
          }),
          yield* serviceResult(body(request, 256 * 1024)),
        )
        if (!input.secrets.length || input.secrets.length > 32)
          throw new HttpError(400, 'Provide between 1 and 32 secrets.')
        return yield* serviceResult(
          (async () => {
            const { mkdir, writeFile } = await import('node:fs/promises')
            const { homedir } = await import('node:os')
            const { join } = await import('node:path')
            const safeTask = input.taskId.replace(/[^a-zA-Z0-9._-]/g, '_')
            const dir = join(
              process.env.DOVO_DATA_ROOT ?? join(homedir(), '.dovo'),
              'secrets',
              safeTask,
            )
            await mkdir(dir, { recursive: true, mode: 0o700 })
            const seen = new Set<string>()
            const files: Array<{ name: string; path: string }> = []
            for (const entry of input.secrets) {
              const name = entry.name.trim()
              if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/.test(name))
                throw new HttpError(400, `Invalid secret name: ${name}`)
              const lower = name.toLowerCase()
              if (seen.has(lower)) throw new HttpError(400, `Duplicate secret name: ${name}`)
              seen.add(lower)
              const filePath = join(dir, `${name}.secret`)
              await writeFile(filePath, `${entry.value}\n`, { mode: 0o600 })
              files.push({ name, path: filePath })
            }
            return { files }
          })(),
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
      if (
        (path === '/api/desktop/quick-ai' && (method === 'GET' || method === 'POST')) ||
        (path === '/api/desktop/ocr' && method === 'POST')
      ) {
        if (agentDeviceAccess) throw new HttpError(403, 'Quick AI requires a paired human client.')
        if (method === 'GET') return s.titles.quickAiOptions()
        const ocr = path === '/api/desktop/ocr'
        const input = yield* serviceResult(body(request, ocr ? 8 * 1024 * 1024 : 512 * 1024))
        const controller = new AbortController()
        const abort = () => controller.abort()
        request.socket.once('close', abort)
        try {
          if (ocr) {
            const { data } = decode(
              mutableStruct({ data: minValue(maxValue(Schema.String, 8 * 1024 * 1024), 1) }),
              input,
            )
            return yield* runtimeOperation(() => launcherOcr(data, controller.signal))
          }
          return yield* s.titles.quickAiEffect(input, controller.signal, progress)
        } finally {
          request.socket.off('close', abort)
        }
      }
      if (method === 'POST' && path === '/api/desktop/evidence') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Project evidence requires a paired human client.')
        const input = yield* serviceResult(body(request, 16384))
        return yield* runtimeOperation(() => launcherEvidence(s, input))
      }
      if (
        method === 'POST' &&
        (path === '/api/browser/transfer' || path === '/api/browser/transfer/check')
      ) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Browser transfer requires a paired human client.')
        if (path === '/api/browser/transfer/check')
          return s.encryptedBrowserLinks.check(
            yield* serviceResult(body(request, 1024)),
            Date.now(),
          )
        return s.encryptedBrowserLinks.exchange(
          yield* serviceResult(body(request, 4_010_000)),
          Date.now(),
        )
      }
      if (method === 'GET' && path === '/api/device-sync-key') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Device sync requires a paired human client.')
        return { key: s.deviceSyncKey }
      }
      if (method === 'POST' && path === '/api/desktop/clipboard') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Clipboard sync requires a paired human client.')
        return s.encryptedClipboard.exchange(
          yield* serviceResult(body(request, 5 * 1024 * 1024)),
          Date.now(),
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
        if (command.action === 'snooze') {
          if (!command.wakeupId || command.snoozedUntil === undefined)
            throw new HttpError(400, 'Provide wakeupId and snoozedUntil (or null) to snooze.')
          const wakeup = s.botWakeups.snooze(run.taskId, command.wakeupId, command.snoozedUntil)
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
            quietHours: command.quietHours,
            skipIfBusy: command.skipIfBusy,
            onlyOnChange: command.onlyOnChange,
            snoozedUntil: command.snoozedUntil,
          },
          'bot',
        )
        return { wakeup }
      }
      if (method === 'GET' && path === '/api/studio-extensions/hooks')
        return { events: s.studioExtensions.recentHooks() }
      if (method === 'GET' && path === '/api/sovereign-apps')
        return { apps: s.sovereignApps.list() }
      if (method === 'GET' && path === '/api/missions') return { programs: s.missions.list() }
      if (method === 'GET' && path === '/api/tactic-commons')
        return {
          capsules: s.tacticCommons.listCapsules(),
          forks: s.tacticCommons.listForks(),
          verdicts: s.tacticCommons.listVerdicts(),
          trustedPeers: s.tacticCommons.listTrustedPeers(),
          publicKeyBase64: s.proofSigner.publicKeyBase64(),
        }
      if (method === 'GET' && path === '/api/tactic-commons/bundle')
        return {
          bundle: s.tacticCommons.exportBundle({
            verifiedOnly: url.searchParams.get('verifiedOnly') === '1',
          }),
        }
      if (method === 'GET' && path === '/api/meshware/channels')
        return {
          channels: s.meshwareFabric.listChannels(),
          kernels: s.meshwareFabric.listKernels(),
          oracleGates: s.meshwareFabric.listOracleGates(),
          grants: s.meshwareFabric.listPeerGrants(),
        }
      if (method === 'GET' && path === '/api/peer-sync') return s.peerSync.status()
      if (method === 'POST' && path === '/api/peer-sync') {
        if (run || request.headers['x-dovo-agent-access'] === '1')
          throw new HttpError(403, 'Paired human client required')
        const payload = (yield* serviceResult(body(request, 64 * 1024))) as {
          action?: string
          enabled?: boolean
          intervalSeconds?: number
          autoDiscoverPairedPeers?: boolean
          syncTactics?: boolean
          tacticMirrorUrls?: Array<{ url: string; label?: string; bearerToken?: string }>
          channelId?: string
          peerUrl?: string
          actorId?: string
          peerToken?: string
        }
        if (payload.action === 'sync_now') {
          const runSummary = yield* serviceResult(s.peerSync.syncOnce())
          return { status: s.peerSync.status(), run: runSummary }
        }
        if (payload.action === 'subscribe') {
          if (!payload.channelId || !payload.peerUrl || !payload.actorId) {
            throw new HttpError(400, 'Provide channelId, peerUrl, and actorId to subscribe.')
          }
          return s.peerSync.subscribeChannel({
            channelId: payload.channelId,
            peerUrl: payload.peerUrl,
            actorId: payload.actorId,
            ...(payload.peerToken ? { peerToken: payload.peerToken } : {}),
          })
        }
        if (payload.action === 'unsubscribe') {
          if (!payload.channelId) throw new HttpError(400, 'Provide channelId to unsubscribe.')
          return s.peerSync.unsubscribeChannel(payload.channelId, payload.peerUrl)
        }
        return s.peerSync.configure({
          enabled: payload.enabled,
          intervalSeconds: payload.intervalSeconds,
          autoDiscoverPairedPeers: payload.autoDiscoverPairedPeers,
          syncTactics: payload.syncTactics,
          ...(payload.tacticMirrorUrls ? { tacticMirrorUrls: payload.tacticMirrorUrls } : {}),
        })
      }
      if (method === 'GET' && path === '/api/knowledge-brain/status')
        return s.knowledgeBrain.embeddingStatus()
      if (method === 'GET' && path === '/api/knowledge-brain/search') {
        if (agentDeviceAccess) throw new HttpError(403, 'Paired human client required')
        const query = url.searchParams.get('q')?.trim()
        if (!query || query.length > 400)
          throw new HttpError(400, 'Enter a query of 1 to 400 characters')
        const requested = Number(url.searchParams.get('limit') ?? 10)
        if (!Number.isFinite(requested)) throw new HttpError(400, 'Invalid search limit')
        const limit = Math.max(1, Math.min(20, Math.trunc(requested)))
        const repositoryId = url.searchParams.get('repositoryId')
        const { repositories } = s.store.get()
        if (repositoryId !== null) {
          const repo = repositories.find((entry) => entry.id === repositoryId)
          if (!repo) throw new HttpError(404, 'Repository not found')
          const scope = s.clientVaults.scope(repositoryId)
          return {
            hits: yield* serviceResult(
              s.knowledgeBrain.searchAsync(scope, query, repo.path, limit),
            ),
          }
        }
        const projects = s.clientVaults.globalSearchScopes(repositories)
        return {
          hits: yield* serviceResult(s.knowledgeBrain.searchProjects(projects, query, limit)),
        }
      }
      if (method === 'GET' && path === '/api/client-vaults')
        return s.clientVaults.run({ action: 'list' })
      if (method === 'GET' && path === '/api/capability-leases')
        return { leases: s.capabilityLeases.list() }
      if (method === 'GET' && path === '/api/egress-proxy') {
        const scopeKindParam = url.searchParams.get('scopeKind')
        const scopeKind =
          scopeKindParam === 'bot' || scopeKindParam === 'repository' ? scopeKindParam : 'sandbox'
        const scopeId = url.searchParams.get('scopeId') || 'default'
        const scope = { scopeKind, scopeId } as const
        return {
          policy: s.egressProxy.get(scope),
          audit: s.egressProxy.audit(scope, 50),
        }
      }
      const domainTool =
        method === 'POST' ? domainTools.find((tool) => tool.devicePath === path) : undefined
      if (domainTool || (method === 'POST' && mobileControlPosts.has(path))) {
        if (run || request.headers['x-dovo-agent-access'] === '1')
          throw new HttpError(403, 'Paired human client required')
        if (!domainTool)
          return yield* serviceResult(
            mobileControlCommand(s, path, yield* serviceResult(body(request, 16000)), device.id),
          )
        return yield* serviceResult(
          dispatchDomainTool(s, domainTool, yield* serviceResult(body(request, 2 * 1024 * 1024)), {
            deviceId: device.id,
            owner: device.owner,
          }),
        )
      }
      if (isAgentToolsRoute(method, path)) {
        return yield* agentToolsRoute(request, path, run, () =>
          authenticateRuntimeOperation(s, token),
        )
      }
      if (
        run &&
        method === 'POST' &&
        (path === '/api/devices/reservations' ||
          path === '/api/devices/reserve' ||
          path === '/api/devices/release')
      ) {
        const raw = yield* serviceResult(body(request, 16 * 1024))
        if (path === '/api/devices/reservations') {
          return { reservations: s.deviceReservations.list() }
        }
        const input = decode(
          mutableStruct({
            taskId: Schema.String,
            deviceId: maxValue(minValue(Schema.String, 1), 200),
            leaseMs: Schema.optional(
              Schema.Number.pipe(
                Schema.check(Schema.isInt()),
                Schema.check(Schema.isBetween({ minimum: 5000, maximum: 3_600_000 })),
              ),
            ),
            generation: Schema.optional(Schema.Int),
          }),
          raw,
        )
        if (path === '/api/devices/reserve') {
          const reservation = s.deviceReservations.reserve(
            input.deviceId,
            run.taskId,
            input.leaseMs ?? 10 * 60 * 1000,
          )
          return { reservation }
        }
        const existing = s.deviceReservations.get(input.deviceId)
        const released = existing
          ? s.deviceReservations.release(
              input.deviceId,
              run.taskId,
              input.generation ?? existing.generation,
            )
          : false
        return { released, deviceId: input.deviceId }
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
      if (method === 'POST' && path === '/api/agent/briefs') {
        if (!run) throw new HttpError(403, 'Brief tools require an active agent run')
        const input = decode(
          Schema.Struct({ taskId: Schema.String, command: agentBriefCommandSchema }),
          yield* serviceResult(body(request, 256 * 1024)),
        )
        if (
          run.readOnly &&
          !(AGENT_BRIEF_READ_ACTIONS as readonly string[]).includes(input.command.action)
        ) {
          throw new HttpError(403, 'This agent has read-only access to Briefs.')
        }
        const task = s.store.taskSummary(run.taskId)
        return s.briefs.executeAgentCommand(input.command, {
          taskId: run.taskId,
          repositoryId: task.repositoryId,
          boundBriefId: task.briefId,
          readOnly: run.readOnly,
          actorLabel: `thread:${run.taskId.slice(0, 8)}`,
        })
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
        return yield* subagentsRoute(request, path, device, run)
      }
      if (method === 'POST' && path.startsWith('/api/artifacts/')) {
        return yield* artifactsRoute(request, path, device, run, agentDeviceAccess)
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
        const input = yield* serviceResult(body(request, 256 * 1024))
        const registration = yield* serviceResult(
          s.retrievalPeers.verifyPortChanges(device.id, input),
        )
        s.devices.authenticate(token)
        return s.retrievalPeers.register(device.id, registration)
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
      if (method === 'POST' && path === '/api/state/pinned-tabs') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Shared pinned tabs require a paired human client')
        const input = yield* serviceResult(body(request, STATE_MAX_EXCHANGE_BYTES))
        return s.stateReplication.exchangePinnedTabs(input)
      }
      if (method === 'POST' && path === '/api/state/browser-profiles') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Shared browser profiles require a paired human client')
        const input = yield* serviceResult(body(request, STATE_MAX_EXCHANGE_BYTES))
        return s.stateReplication.exchangeBrowserProfiles(input)
      }
      if (method === 'POST' && path === '/api/state/overview-sections') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Shared overview sections require a paired human client')
        const input = yield* serviceResult(body(request, STATE_MAX_EXCHANGE_BYTES))
        const result = s.stateReplication.exchangeOverviewSections(input)
        s.store.bumpRevision()
        return result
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
        const registration = yield* serviceResult(
          s.retrievalPeers.verifyPortChanges(
            device.id,
            yield* serviceResult(body(request, 256 * 1024)),
          ),
        )
        s.devices.authenticate(token)
        if (scope === 'local')
          studioPeers(s).register(device.id, registration, () => {
            s.devices.authenticate(token)
          })
        return s.retrievalPeers.registerStudio(device.id, registration, scope)
      }
      if (method === 'POST' && path === '/api/studio/workspace-bundle/receive') {
        authenticateRuntimeOperation(s, token)
        return receiveWorkspaceBundle(s, yield* serviceResult(body(request, 16 * 1024 * 1024)))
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
            crew: Schema.optional(crewContextSchema),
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
              input.policy && { ...input.policy, crew: input.crew },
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
                task.consumedMessageIds?.includes(messageId) ||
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
              '/api/bots/wakeup/toggle',
              '/api/bots/wakeup/snooze',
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
        void s.lockedUseProvider.unenroll(device.id).catch(() => {})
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
              '/api/tasks/files/upload',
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
      if (method === 'POST' && path === '/api/tasks/checkpoint') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Thread checkpoint overrides require a paired human client.')
        const input = decode(
          taskCheckpointRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        if (input.clear) {
          s.store.updateTask(input.taskId, (task) => ({ ...task, statusCheckpoint: undefined }))
          return { cleared: true }
        }
        if (!input.status || !input.summary?.trim()) {
          throw new HttpError(400, 'Provide both status and summary when setting a checkpoint.')
        }
        const checkpoint = {
          status: input.status,
          summary: input.summary.trim().slice(0, 280),
          updatedAt: new Date().toISOString(),
          updatedBy: 'human' as const,
        }
        s.store.updateTask(input.taskId, (task) => ({ ...task, statusCheckpoint: checkpoint }))
        return { checkpoint }
      }
      if (
        method === 'POST' &&
        (path === '/api/diagnostics/host-resources' ||
          path.startsWith('/api/thread-groups/') ||
          path === '/api/jobs/test-condition' ||
          path === '/api/jobs/draft-from-prompt' ||
          path === '/api/bots/digest/preview' ||
          path === '/api/bots/suggestions/feedback' ||
          path === '/api/bots/proactive-rules/set' ||
          path.startsWith('/api/previews/browser/takeover/') ||
          path === '/api/previews/browser/history-import' ||
          path === '/api/previews/browser/history-import/list' ||
          path === '/api/connectors/messaging/local-ingest')
      )
        return yield* tierFeaturesRoute(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && isRound2Route(path))
        return yield* createRound2Route(s)(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && isRound34Route(path))
        return yield* createRound34Route(s)(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && isDailyErgonomicsRoute(path))
        return yield* createDailyErgonomicsRoute(s)(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && isCompetitiveRoute(path))
        return yield* createCompetitiveRoute(s)(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && isT3FeatureRoute(path))
        return yield* createT3FeaturesRoute(s)(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && path.startsWith('/api/bots/'))
        return yield* botsRoute(request, path, agentDeviceAccess)
      if (method === 'POST' && path.startsWith('/api/bot-items/'))
        return yield* botItemsRoute(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && path === '/api/review/attribution/record') {
        const input = (yield* serviceResult(body(request, 2 * 1024 * 1024))) as {
          checkoutId: string
          filePath: string
          nextText: string
          author: 'ai' | 'human'
          taskId?: string
          turnId?: string
          model?: string
        }
        return yield* serviceResult(s.lineAttributions.recordEdit(input))
      }
      if (method === 'POST' && path === '/api/review/attribution/get') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          checkoutId: string
          filePath: string
        }
        return yield* serviceResult({
          attribution: s.lineAttributions.get(input.checkoutId, input.filePath) ?? null,
        })
      }
      if (method === 'POST' && path === '/api/review/attribution/summary') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { checkoutId: string }
        return yield* serviceResult({
          files: s.lineAttributions.summarizeCheckout(input.checkoutId),
        })
      }
      if (method === 'POST' && path === '/api/browser/cookies/discover') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Browser cookie discovery requires a human client.')
        return yield* serviceResult({ profiles: discoverLocalBrowserProfiles() })
      }
      if (method === 'POST' && path === '/api/browser/cookies/import') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Browser cookie import requires a human client.')
        const input = yield* serviceResult(body(request, 2 * 1024 * 1024))
        const parsed = input as {
          dovoProfileId: string
          sourceBrowser: string
          cookieDbPath?: string
          domains?: string[]
          cookies?: {
            name: string
            value: string
            domain: string
            path: string
            secure: boolean
            httpOnly: boolean
            expiresAt?: string
          }[]
        }
        let cookies = parsed.cookies ?? []
        let encryptedSkipped = 0
        if (!cookies.length && parsed.cookieDbPath) {
          const read = readLocalChromiumCookies(parsed.cookieDbPath)
          cookies = read.cookies
          encryptedSkipped = read.encryptedSkipped
        }
        const result = s.browserCookieImports.importCookies({
          dovoProfileId: parsed.dovoProfileId,
          sourceBrowser: parsed.sourceBrowser,
          domains: parsed.domains,
          cookies,
        })
        s.browsers.setImportedCookiesProvider((profileId) =>
          s.browserCookieImports.listCookies(profileId),
        )
        const appliedContexts = yield* serviceResult(
          s.browsers.applyImportedCookies(parsed.dovoProfileId, result.importedCookies),
        )
        return yield* serviceResult({
          batchId: result.batchId,
          importedCount: result.importedCount,
          skippedCount: result.skippedCount,
          appliedContexts,
          encryptedSkipped,
        })
      }
      if (method === 'POST' && path === '/api/browser/cookies/batches') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Browser cookie batch listing requires a human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          dovoProfileId: string
        }
        return yield* serviceResult({
          batches: s.browserCookieImports.listBatches(input.dovoProfileId || 'default'),
        })
      }
      if (method === 'POST' && path === '/api/browser/cookies/clear-imported') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Browser cookie removal requires a human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          dovoProfileId: string
          batchId?: string
        }
        const cleared = s.browserCookieImports.clearBatch(input.dovoProfileId, input.batchId)
        yield* serviceResult(
          s.browsers.removeImportedCookies(input.dovoProfileId, cleared.removedCookies),
        )
        return yield* serviceResult({ removedCount: cleared.removedCount })
      }
      if (method === 'POST' && path === '/api/migration/scan') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Workspace migration requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          directoryPath: string
          source?: 'orca' | 'conductor'
        }
        return yield* serviceResult({
          plan: scanWorkspaceMigration(input.directoryPath, input.source),
        })
      }
      if (method === 'POST' && path === '/api/migration/commit') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Workspace migration requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          directoryPath: string
          source?: 'orca' | 'conductor'
          repositoryName?: string
        }
        return yield* runtimeOperation(() => commitWorkspaceMigration(s, input))
      }
      if (method === 'POST' && path.startsWith('/api/provider-accounts/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Provider accounts require a paired human client.')
        const input = (yield* serviceResult(body(request, 32 * 1024))) as Record<string, unknown>
        if (path === '/api/provider-accounts/list') {
          return yield* serviceResult({ accounts: s.providerAccounts.list() })
        }
        if (path === '/api/provider-accounts/create') {
          const { provider, label, isSystemDefault } = decode(
            mutableStruct({
              provider: providerSchema,
              label: Schema.optional(
                Schema.NullOr(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1)),
              ),
              isSystemDefault: Schema.optional(Schema.NullOr(Schema.Boolean)),
            }),
            input,
          )
          const account = s.providerAccounts.createIsolatedAccount(
            provider,
            label ?? 'Account',
            isSystemDefault ?? false,
          )
          s.store.bumpRevision()
          return yield* serviceResult({ account })
        }
        if (path === '/api/provider-accounts/activate') {
          const account = s.providerAccounts.setActiveAccount(String(input.accountId))
          s.store.bumpRevision()
          return yield* serviceResult({ account })
        }
        throw new HttpError(404, 'Unknown provider accounts endpoint.')
      }
      if (method === 'POST' && path.startsWith('/api/hibernation/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Hibernation settings require a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as Record<string, unknown>
        if (path === '/api/hibernation/status') {
          return yield* serviceResult({
            settings: s.sessionLifecycle.getHibernationSettings(),
            hibernated: s.sessionLifecycle.listHibernated(),
          })
        }
        if (path === '/api/hibernation/settings') {
          const settings = s.sessionLifecycle.setHibernationSettings({
            enabled: Boolean(input.enabled),
            idleMinutes: Number(input.idleMinutes ?? 30),
          })
          s.store.bumpRevision()
          return yield* serviceResult({ settings })
        }
        if (path === '/api/hibernation/resume') {
          const resumed = s.sessionLifecycle.resumeHibernated(String(input.taskId))
          s.store.bumpRevision()
          return yield* serviceResult({ resumed: resumed ?? null })
        }
        throw new HttpError(404, 'Unknown hibernation endpoint.')
      }
      if (method === 'POST' && path === '/api/usage/roster') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Usage roster requires a paired human client.')
        const workspace = s.store.get()
        const localHost = hostname()
        const storedAccounts = s.providerAccounts.list()
        const planLimits = workspace.planLimits ?? []
        const providersWithLimits = new Set(planLimits.map((l) => l.provider))
        const providersWithAgents = new Set(workspace.agents.map((a) => a.provider))
        const activeByProvider = new Map<typeof providerSchema.Type, number>()
        const backupAgentIds = new Set<string>()
        for (const t of workspace.tasks) {
          if (t.archivedAt || t.replica) continue
          const agent = resolveTaskAgent(t, workspace.agents)
          if (
            agent &&
            (t.status === 'running' || t.status === 'review' || Boolean(t.activeRunId))
          ) {
            activeByProvider.set(agent.provider, (activeByProvider.get(agent.provider) ?? 0) + 1)
          }
          if (t.bot?.backupAgentId) backupAgentIds.add(t.bot.backupAgentId)
          for (const backupId of t.bot?.backupAgentIds ?? []) {
            backupAgentIds.add(backupId)
          }
        }
        const backupProviders = new Set<string>()
        for (const ag of workspace.agents) {
          if (backupAgentIds.has(ag.id)) backupProviders.add(ag.provider)
        }
        const entries: UsageRosterEntry[] = []
        const seenProviders = new Set<string>()
        const buildEntry = (acc: {
          id: string
          provider: UsageRosterEntry['provider']
          label: string
          active: boolean
        }): UsageRosterEntry => {
          seenProviders.add(acc.provider)
          const matchingLimits = planLimits.filter((l) => l.provider === acc.provider)
          let usedPercent: number | undefined
          let evenPacePercent: number | undefined
          let resetsAt: string | undefined
          for (const limit of matchingLimits) {
            if (usedPercent === undefined || limit.usedPercent > usedPercent) {
              usedPercent = limit.usedPercent
            }
            if (limit.resetsAt !== undefined) {
              const resetMs = limit.resetsAt < 1e12 ? limit.resetsAt * 1000 : limit.resetsAt
              const resetIso = new Date(resetMs).toISOString()
              if (!resetsAt || resetIso < resetsAt) resetsAt = resetIso
              if (limit.durationMins && limit.durationMins > 0) {
                const windowMs = limit.durationMins * 60_000
                const elapsed = windowMs - (resetMs - Date.now())
                if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= windowMs) {
                  const pace = Math.round((elapsed / windowMs) * 100)
                  if (evenPacePercent === undefined || pace > evenPacePercent) {
                    evenPacePercent = pace
                  }
                }
              }
            }
          }
          return {
            accountId: acc.id,
            provider: acc.provider,
            label: acc.label,
            computers: [localHost],
            ...(usedPercent !== undefined ? { usedPercent } : {}),
            ...(evenPacePercent !== undefined ? { evenPacePercent } : {}),
            ...(resetsAt ? { resetsAt } : {}),
            activeThreadCount: activeByProvider.get(acc.provider) ?? 0,
            isActiveAccount: acc.active,
            isBotBackup: backupProviders.has(acc.provider),
          }
        }
        for (const acc of storedAccounts) entries.push(buildEntry(acc))
        for (const provider of new Set([
          ...providersWithLimits,
          ...providersWithAgents,
          ...activeByProvider.keys(),
        ])) {
          if (seenProviders.has(provider)) continue
          entries.push(
            buildEntry({
              id: `default:${provider}`,
              provider,
              label: `${provider} (system default)`,
              active: true,
            }),
          )
        }
        // Best-effort attach paired computer names for matching providers without blocking offline peers.
        const peers = studioPeers(s).list()
        if (peers.length > 0) {
          yield* runtimeOperation(() =>
            Promise.allSettled(
              peers.slice(0, 8).map(async (peer) => {
                const peerUrl = `${peer.connection.address.replace(/\/$/, '')}/api/provider-accounts/list`
                const resp = await fetch(peerUrl, {
                  method: 'POST',
                  headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${peer.connection.token}`,
                  },
                  body: '{}',
                  signal: AbortSignal.timeout(1500),
                })
                if (!resp.ok) return
                const data = (await resp.json()) as {
                  accounts?: { provider?: string }[]
                }
                const peerProviders = new Set((data.accounts ?? []).map((a) => a.provider))
                for (const entry of entries) {
                  if (peerProviders.has(entry.provider) && !entry.computers.includes(peer.name)) {
                    entry.computers.push(peer.name)
                  }
                }
              }),
            ),
          )
        }
        return yield* serviceResult({ entries })
      }
      if (method === 'POST' && path === '/api/tasks/handoff-to-terminal') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Terminal handoff requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          terminalId?: string
          providerSessionId?: string
          providerSupportsResume?: boolean
          skipSpawn?: boolean
        }
        const task = s.store.taskSummary(input.taskId)
        const resolvedAgent = resolveTaskAgent(task, s.store.get().agents)
        const provider = resolvedAgent?.provider ?? task.harness?.provider ?? ''
        const supportsResume =
          input.providerSupportsResume !== undefined
            ? Boolean(input.providerSupportsResume)
            : ['claude', 'codex', 'opencode', 'pi'].includes(provider)
        const providerSessionId =
          (input.providerSessionId ?? task.sessionId ?? '').trim() || task.id
        let terminalId = input.terminalId?.trim() || ''
        let spawnedTerminalId: string | undefined
        if (!input.skipSpawn && !terminalId) {
          const cwd = yield* runtimeOperation(() =>
            s.checkouts.fileDirectory(task.id).catch(() => process.cwd()),
          )
          const activeAcc =
            resolvedAgent &&
            s.providerAccounts
              .list(resolvedAgent.provider)
              .find((a) => a.active && !a.isSystemDefault)
          const env = activeAcc ? s.providerAccounts.launchEnvForAccount(activeAcc.id) : {}
          const cliResume =
            provider === 'claude'
              ? {
                  command: resolvedAgent?.endpoint || 'claude',
                  args: task.sessionId ? ['--resume', task.sessionId] : [],
                  env,
                }
              : provider === 'codex'
                ? {
                    command: resolvedAgent?.endpoint || 'codex',
                    args: task.sessionId ? ['resume', task.sessionId] : [],
                    env,
                  }
                : provider === 'opencode' || provider === 'pi'
                  ? {
                      command: resolvedAgent?.endpoint || provider,
                      args: task.sessionId ? ['--session', task.sessionId] : [],
                      env,
                    }
                  : undefined
          const created = cliResume
            ? (() => {
                try {
                  return s.terminals.createCommand(
                    task.id,
                    cwd,
                    cliResume,
                    `${task.title || 'Thread'} · Interactive CLI`,
                    undefined,
                    task.repositoryId,
                  )
                } catch {
                  return s.terminals.create(task.id, cwd, undefined, task.repositoryId)
                }
              })()
            : s.terminals.create(task.id, cwd, undefined, task.repositoryId)
          terminalId = created.id
          spawnedTerminalId = created.id
        }
        if (!terminalId) terminalId = `pty-${task.id}`
        try {
          const owner = s.sessionLifecycle.handoffToTerminal({
            taskId: input.taskId,
            threadIdle: task.status !== 'running' && !task.activeRunId,
            queueEmptyOrPaused: !task.queue?.length || Boolean(task.queuePaused),
            providerSupportsResume: supportsResume,
            terminalId,
            providerSessionId,
            transcriptWatermark: task.history.messages,
          })
          s.activity.add('task', task.id, 'Handed off thread to interactive terminal', {
            terminalId,
            providerSessionId,
          })
          s.store.bumpRevision()
          return yield* serviceResult({ owner, terminalId })
        } catch (cause) {
          if (spawnedTerminalId) {
            void s.terminals.close(spawnedTerminalId).catch(() => {})
          }
          throw cause
        }
      }
      if (method === 'POST' && path === '/api/tasks/return-from-terminal') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Terminal return requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          ptyProcessExited?: boolean
          watermarkCommitted?: boolean
        }
        const currentOwner = s.sessionLifecycle.getOwner(input.taskId)
        let ptyExited = input.ptyProcessExited
        if (ptyExited === undefined && currentOwner.kind === 'interactive-pty') {
          const liveTerm = s.terminals.list().find((t) => t.id === currentOwner.terminalId)
          if (liveTerm && !liveTerm.exited) {
            yield* runtimeOperation(() =>
              s.terminals.close(currentOwner.terminalId).catch(() => {}),
            )
          }
          ptyExited = true
        }
        const owner = s.sessionLifecycle.returnFromTerminal({
          taskId: input.taskId,
          ptyProcessExited: ptyExited ?? true,
          watermarkCommitted: input.watermarkCommitted ?? true,
        })
        s.activity.add('task', input.taskId, 'Returned thread from interactive terminal')
        s.store.bumpRevision()
        return yield* serviceResult({ owner })
      }
      if (method === 'POST' && path.startsWith('/api/skills/mcp-discovery/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'MCP skill discovery requires a paired human client.')
        const input = (yield* serviceResult(body(request, 256 * 1024))) as Record<string, unknown>
        if (path === '/api/skills/mcp-discovery/list') {
          return yield* serviceResult({ skills: s.mcpSkillsDiscovery.list() })
        }
        if (path === '/api/skills/mcp-discovery/shared') {
          return yield* serviceResult({ skills: s.mcpSkillsDiscovery.listSharedSkills() })
        }
        if (path === '/api/skills/mcp-discovery/refresh') {
          const explicitServer = typeof input.server === 'string' ? input.server.trim() : ''
          if (explicitServer && Array.isArray(input.skills)) {
            const synced = s.mcpSkillsDiscovery.syncServerSkills(
              explicitServer,
              input.skills as {
                name: string
                description: string
                version?: string
                content: string
              }[],
            )
            s.store.bumpRevision()
            return yield* serviceResult({
              skills: s.mcpSkillsDiscovery.list(),
              syncedCount: synced.length,
              scannedServers: [explicitServer],
            })
          }
          const workspace = s.store.get()
          const allServers = [
            ...(resolveScopedSettings(s.defaults.get()).resources?.mcpServers ?? []),
            ...workspace.agents.flatMap((ag) => ag.resources?.mcpServers ?? []),
            ...workspace.tasks.flatMap((t) => t.bot?.resources?.mcpServers ?? []),
          ]
          const seenServerNames = new Set<string>()
          const servers = allServers.filter((srv) => {
            if (srv.enabled === false) return false
            if (explicitServer && srv.name !== explicitServer) return false
            if (seenServerNames.has(srv.name)) return false
            seenServerNames.add(srv.name)
            return true
          })
          const scannedServers: string[] = []
          const cwd = process.cwd()
          for (const srv of servers) {
            try {
              const found = yield* runtimeOperation(() =>
                s.mcpApps.discoverSkills(srv, cwd, AbortSignal.timeout(15_000)),
              )
              if (found.length > 0) {
                s.mcpSkillsDiscovery.syncServerSkills(srv.name, found)
              }
              scannedServers.push(srv.name)
            } catch {
              // Individual server errors must not block discovering skills from healthy servers.
            }
          }
          s.store.bumpRevision()
          return yield* serviceResult({
            skills: s.mcpSkillsDiscovery.list(),
            scannedServers,
          })
        }
        if (path === '/api/skills/mcp-discovery/approve') {
          const skill = s.mcpSkillsDiscovery.setApproval(
            String(input.server),
            String(input.name),
            Boolean(input.approved),
            typeof input.sharedAcrossPairedHosts === 'boolean'
              ? input.sharedAcrossPairedHosts
              : undefined,
          )
          s.store.bumpRevision()
          return yield* serviceResult({ skill })
        }
        throw new HttpError(404, 'Unknown MCP skill discovery endpoint.')
      }
      if (method === 'POST' && path === '/api/repo-config/inspect') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Repo config trust requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          repoPath: string
          repoCanonicalId: string
        }
        const loaded = loadDovoRepoConfig(input.repoPath)
        const trust = loaded.config
          ? s.repoConfigs.checkRepoTrust(input.repoCanonicalId, loaded.config, loaded.scriptHash)
          : 'no-scripts'
        return yield* serviceResult({ ...loaded, trust })
      }
      if (method === 'POST' && path === '/api/repo-config/trust') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Trusting repo scripts requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          repoCanonicalId: string
          scriptHash: string
          revoke?: boolean
        }
        if (input.revoke) s.repoConfigs.revokeRepoTrust(input.repoCanonicalId)
        else s.repoConfigs.trustRepoScripts(input.repoCanonicalId, input.scriptHash, device.id)
        s.store.bumpRevision()
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/multi-repo/list') {
        return yield* serviceResult({ workspaces: s.repoConfigs.listMultiRepoWorkspaces() })
      }
      if (method === 'POST' && path === '/api/multi-repo/upsert') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Multi-repo workspaces require a paired human client.')
        const input = (yield* serviceResult(body(request, 32 * 1024))) as Parameters<
          typeof s.repoConfigs.upsertMultiRepoWorkspace
        >[0]
        const workspace = s.repoConfigs.upsertMultiRepoWorkspace(input)
        s.store.bumpRevision()
        return yield* serviceResult({ workspace })
      }
      if (method === 'POST' && path === '/api/multi-repo/delete') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Multi-repo workspaces require a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { id: string }
        s.repoConfigs.deleteMultiRepoWorkspace(input.id)
        s.store.bumpRevision()
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/multi-repo/create-worktree') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Multi-repo worktree creation requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          workspaceId: string
          branchName: string
        }
        const ws = s.repoConfigs.listMultiRepoWorkspaces().find((w) => w.id === input.workspaceId)
        if (!ws) throw new HttpError(404, 'Multi-repo workspace not found.')
        const safeBranch = input.branchName.trim().replace(/[^a-zA-Z0-9._/-]+/g, '-')
        if (!safeBranch) throw new HttpError(400, 'Provide a valid branch name.')
        const repos = s.store.get().repositories
        const created: { repositoryId: string; repoPath: string; worktreePath: string }[] = []
        let failedError: string | undefined
        for (const repoId of ws.memberRepositoryIds) {
          const repo = repos.find((r) => r.id === repoId && r.kind !== 'scratch')
          if (!repo) {
            failedError = `Member repository ${repoId} not found.`
            break
          }
          const wtPath = join(
            s.preferences.worktreesRoot(),
            `multi-${ws.id.slice(0, 8)}-${repo.id.slice(0, 8)}-${Date.now()}`,
          )
          const addExit = yield* Effect.exit(
            runtimeOperation(async () => {
              await s.git.addWorktree(repo.path, wtPath, ['-b', safeBranch, wtPath])
              const loaded = loadDovoRepoConfig(repo.path)
              if (loaded?.config) {
                linkDovoSharedDirectories(
                  repo.id,
                  wtPath,
                  loaded.config,
                  join(s.preferences.worktreesRoot(), '_shared-caches'),
                )
              }
            }),
          )
          if (Exit.isFailure(addExit)) {
            failedError = String(addExit.cause)
            break
          }
          created.push({ repositoryId: repo.id, repoPath: repo.path, worktreePath: wtPath })
        }
        const plan = planAlignedWorktreeRollback(
          created.map((c) => c.worktreePath),
          Boolean(failedError),
        )
        if (failedError) {
          for (const wtPath of plan.toRollback) {
            const entry = created.find((c) => c.worktreePath === wtPath)
            if (entry) {
              yield* Effect.exit(
                runtimeOperation(() =>
                  s.git.checkoutCommand(entry.repoPath, [
                    'worktree',
                    'remove',
                    '--force',
                    '--force',
                    entry.worktreePath,
                  ]),
                ),
              )
              yield* Effect.exit(
                runtimeOperation(() =>
                  s.git.checkoutCommand(entry.repoPath, ['branch', '-D', safeBranch]),
                ),
              )
            }
          }
          throw new HttpError(400, `Multi-repo worktree creation rolled back: ${failedError}`)
        }
        return yield* serviceResult({ branchName: safeBranch, worktrees: created })
      }
      if (method === 'POST' && path === '/api/jobs/precheck/test') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Precheck testing requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          command: string
          cwd: string
          timeoutSeconds?: number
          invertExitCode?: boolean
        }
        return yield* serviceResult(runAutomationPrecheck(input))
      }
      if (method === 'POST' && path === '/api/secrets/test-reference') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Testing external secrets requires a paired human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          reference: Parameters<typeof s.externalSecrets.testReference>[0]
        }
        return yield* serviceResult(s.externalSecrets.testReference(input.reference))
      }
      if (method === 'POST' && path === '/api/secrets/clear-cache') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Clearing secret cache requires a paired human client.')
        s.externalSecrets.clearCache()
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/api/bot-rooms/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Bot Rooms are managed by the paired owner.')
        const input = yield* serviceResult(body(request, 256 * 1024))
        if (path === '/api/bot-rooms/list')
          return yield* serviceResult({ rooms: s.botRooms.list() })
        if (path === '/api/bot-rooms/create') {
          const { title, members } = decode(
            mutableStruct({
              title: Schema.optional(Schema.NullOr(Schema.String)),
              members: Schema.optional(Schema.NullOr(roomMembers)),
            }),
            input,
          )
          const room = s.botRooms.create({
            title: title ?? 'Bot Room',
            owningRuntimeId: s.runtimeId,
            members: members ?? [],
          })
          s.store.bumpRevision()
          return yield* serviceResult({ room })
        }
        if (path === '/api/bot-rooms/update-members') {
          const update = decode(
            mutableStruct({
              roomId: idSchema,
              expectedRevision: Schema.optional(Schema.NullOr(idSchema)),
              members: roomMembers,
            }),
            input,
          )
          const room = s.botRooms.updateMembers(
            update.roomId,
            update.expectedRevision ?? undefined,
            update.members,
          )
          s.store.bumpRevision()
          return yield* serviceResult({ room })
        }
        if (path === '/api/bot-rooms/messages') {
          const { roomId } = decode(mutableStruct({ roomId: idSchema }), input)
          return yield* serviceResult({
            messages: s.botRooms.messages(roomId),
            dispatches: s.botRooms.dispatches(roomId),
          })
        }
        if (path === '/api/bot-rooms/post') {
          const post = decode(
            mutableStruct({
              roomId: idSchema,
              text: botRoomMessageSchema.fields.text,
              mutationId: Schema.optional(Schema.NullOr(maxValue(Schema.String, 200))),
              authorLabel: Schema.optional(Schema.NullOr(botRoomMessageSchema.fields.authorLabel)),
              mentionedBotIds: Schema.optional(Schema.NullOr(mutableArray(idSchema))),
            }),
            input,
          )
          const headerMutationId = request.headers['x-dovo-mutation-id']
          const mutationId =
            (typeof headerMutationId === 'string' ? headerMutationId : undefined) ??
            post.mutationId ??
            undefined
          const roomId = post.roomId
          const text = post.text
          const existingRoom = s.botRooms.get(roomId)
          const explicitMentions = post.mentionedBotIds ?? []
          const inferredMentions =
            explicitMentions.length > 0 || !existingRoom
              ? explicitMentions
              : existingRoom.members
                  .filter((m) => text.toLowerCase().includes(`@${m.displayName.toLowerCase()}`))
                  .map((m) => m.botId)
          const res = s.botRooms.postMessage({
            roomId,
            isOwnerPost: true,
            mutationId,
            authorLabel: post.authorLabel ?? 'You',
            text,
            mentionedBotIds: inferredMentions,
            memberAvailability: (member) => {
              if (member.runtimeId === s.runtimeId) {
                const task = s.store
                  .get()
                  .tasks.find((t) => t.id === member.botId && t.bot && !t.archivedAt)
                if (!task) return 'removed'
                return task.bot?.state === 'paused' ? 'paused' : 'active'
              }
              return 'active'
            },
          })
          const room = s.botRooms.get(roomId)
          if (room && !res.duplicateMutation && res.dispatches.length > 0) {
            yield* serviceResult(dispatchBotRoomPost(s, room, res.message, res.dispatches))
          }
          s.store.bumpRevision()
          return yield* serviceResult(res)
        }
        if (path === '/api/bot-rooms/stop-member') {
          const { roomId, dispatchId } = decode(
            mutableStruct({
              roomId: idSchema,
              dispatchId: maxValue(minValue(Schema.String, 1), 240),
            }),
            input,
          )
          const dispatch = s.botRooms.updateDispatchStatus(
            roomId,
            dispatchId,
            'stopped',
            'Stopped by owner',
          )
          const worker = s.store
            .get()
            .tasks.find((task) => task.botJob?.runId === dispatchId && !task.archivedAt)
          if (worker) {
            s.tasks.cancel(worker.id)
          }
          s.store.bumpRevision()
          return yield* serviceResult({ dispatch })
        }
        if (path === '/api/bot-rooms/archive' || path === '/api/bot-rooms/restore') {
          const { roomId } = decode(mutableStruct({ roomId: idSchema }), input)
          const room = s.botRooms.archive(roomId, path.endsWith('/archive'))
          s.store.bumpRevision()
          return yield* serviceResult({ room })
        }
        throw new HttpError(404, 'Unknown Bot Room endpoint.')
      }
      if (method === 'POST' && path.startsWith('/api/bot-trust/')) {
        if (agentDeviceAccess)
          throw new HttpError(403, 'External trust policies require a paired human client.')
        const input = (yield* serviceResult(body(request, 64 * 1024))) as Record<string, unknown>
        if (path === '/api/bot-trust/policy/get') {
          return yield* serviceResult({ policy: s.externalTrust.getPolicy(String(input.botId)) })
        }
        if (path === '/api/bot-trust/policy/set') {
          const policy = s.externalTrust.setPolicy(
            String(input.botId),
            input.policy as Parameters<typeof s.externalTrust.setPolicy>[1],
          )
          s.store.bumpRevision()
          return yield* serviceResult({ policy })
        }
        if (path === '/api/bot-trust/access-requests/decide') {
          const decision = decode(
            mutableStruct({
              requestId: idSchema,
              decision: Schema.Literals(['allow-once', 'allow-sender', 'deny']),
              executionMode: Schema.optional(externalExecutionModeSchema),
            }),
            input,
          )
          const updated = s.store.transaction(() => {
            const result = s.externalTrust.decideAccessRequest(
              decision.requestId,
              decision.decision,
              decision.executionMode,
              (approved) => {
                const queued = s.localConnectors.queueApprovedRequest(s, approved)
                if (approved.decision === 'allow-once' && !queued)
                  throw new HttpError(
                    409,
                    'This message is no longer available for review. Check the source and refresh.',
                  )
              },
            )
            s.store.bumpRevision()
            return result
          })
          return yield* serviceResult({ accessRequest: updated })
        }
        if (path === '/api/bot-trust/access-requests/revoke') {
          const { botId, sender } = decode(
            mutableStruct({ botId: idSchema, sender: allowedExternalSenderSchema }),
            input,
          )
          const policy = s.externalTrust.getPolicy(botId)
          const allowedSenders = policy.allowedSenders.filter((entry) => {
            if (
              entry.connector !== sender.connector ||
              entry.externalUserId !== sender.externalUserId
            )
              return true
            if (entry.addedAt !== sender.addedAt || entry.executionMode !== sender.executionMode)
              throw new HttpError(409, 'Sender access changed. Refresh and retry.')
            return false
          })
          if (allowedSenders.length !== policy.allowedSenders.length) {
            s.externalTrust.setPolicy(botId, { ...policy, allowedSenders })
            s.store.bumpRevision()
          }
          return yield* serviceResult({ ok: true })
        }
        if (path === '/api/bot-trust/webhooks/create') {
          const { botId, label } = decode(
            mutableStruct({
              botId: idSchema,
              label: Schema.optional(Schema.NullOr(Schema.String)),
            }),
            input,
          )
          const webhook = s.externalTrust.createWebhook(botId, label ?? 'Webhook')
          return yield* serviceResult({ webhook })
        }
        if (path === '/api/bot-trust/webhooks/rotate') {
          const webhook = s.externalTrust.rotateWebhookKey(String(input.hookId))
          return yield* serviceResult({ webhook })
        }
        if (path === '/api/bot-trust/webhooks/dead-letters') {
          const botId = typeof input.botId === 'string' ? input.botId : undefined
          const limit = typeof input.limit === 'number' ? input.limit : undefined
          const includeReplayed = input.includeReplayed === true
          return yield* serviceResult({
            deadLetters: s.externalTrust.listWebhookDeadLetters({
              botId,
              limit,
              includeReplayed,
            }),
          })
        }
        if (path === '/api/bot-trust/webhooks/replay') {
          const { id, replayKey } = decode(
            mutableStruct({
              id: idSchema,
              replayKey: Schema.optional(maxValue(Schema.String, 200)),
            }),
            input,
          )
          const prepared = s.externalTrust.prepareWebhookDeadLetterReplay(id, replayKey)
          if (prepared.alreadyReplayed) {
            return yield* serviceResult({
              ok: true,
              alreadyReplayed: true,
              deadLetter: prepared.item,
            })
          }
          let parsed: Record<string, unknown> | undefined
          let plainText = false
          const rawBody = prepared.item.payloadJson
          if (rawBody.trim()) {
            try {
              const decoded: unknown = JSON.parse(rawBody)
              if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
                parsed = decoded as Record<string, unknown>
              }
            } catch {
              plainText = true
            }
          }
          const senderId = parseSignedWebhookField(
            parsed?.senderId,
            parsed?.sender,
            `webhook:${prepared.item.hookId}`,
            'senderId',
          )
          const senderName = parseSignedWebhookField(
            parsed?.senderName,
            parsed?.author,
            'Signed Webhook (Replayed)',
            'senderName',
          )
          const text =
            typeof parsed?.text === 'string'
              ? parsed.text
              : typeof parsed?.message === 'string'
                ? parsed.message
                : plainText
                  ? rawBody
                  : rawBody.slice(0, 8000)
          const digest = createHash('sha256')
            .update(`webhook-dead-letter-replay:${id}:${prepared.effectiveKey}`)
            .digest('hex')
          const deterministicTaskId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`
          const handled = processInboundExternalEvent(s, {
            botId: prepared.item.botId,
            connector: 'signed-webhook',
            senderId,
            senderName,
            text,
            sourceLabel: prepared.item.hookId,
            taskId: deterministicTaskId,
          })
          const deadLetter = s.externalTrust.markWebhookDeadLetterReplayed(
            id,
            prepared.effectiveKey,
          )
          return yield* serviceResult({
            ok: true,
            alreadyReplayed: false,
            deadLetter,
            ...handled,
          })
        }
        if (path === '/api/bot-trust/connectors/list') {
          const botId = typeof input.botId === 'string' ? input.botId : undefined
          const policy = botId ? s.externalTrust.getPolicy(botId) : undefined
          const connectors = s.localConnectors.deliveryList(botId)
          return yield* serviceResult({
            allowedSenders: policy?.mode === 'allowlist' ? policy.allowedSenders : [],
            connectors,
            reviewableRequestIds: botId
              ? s.localConnectors.reviewableRequestIds(botId, connectors)
              : [],
          })
        }
        if (path === '/api/bot-trust/connectors/upsert') {
          const config = decode(
            mutableStruct({
              id: Schema.optional(idSchema),
              botId: idSchema,
              kind: localConnectorKindSchema,
              label: maxValue(Schema.String, 120),
              enabled: Schema.optional(Schema.Boolean),
              secretRef: Schema.optional(externalSecretReferenceSchema),
              target: Schema.optional(maxValue(Schema.String, 4096)),
              pollIntervalSeconds: Schema.optional(Schema.Number),
            }),
            input,
          )
          if (!config.id && !s.store.taskSummary(config.botId).bot)
            throw new HttpError(400, 'Choose a Bot for this connector.')
          const connector = s.localConnectors.upsert(config)
          s.store.bumpRevision()
          return yield* serviceResult({ connector })
        }
        if (path === '/api/bot-trust/connectors/delete') {
          s.localConnectors.remove(String(input.id))
          s.store.bumpRevision()
          return yield* serviceResult({ ok: true })
        }
        if (path === '/api/bot-trust/connectors/connect-slack') {
          return yield* serviceResult(s.localConnectors.connectSlackSocketMode(s, String(input.id)))
        }
        if (path === '/api/bot-trust/connectors/poll-now') {
          return yield* serviceResult(s.localConnectors.pollWithReport(s, String(input.id)))
        }
        throw new HttpError(404, 'Unknown external trust endpoint.')
      }
      if (method === 'POST' && path.startsWith('/api/bot-suggestions/'))
        return yield* botSuggestionsRoute(request, path, agentDeviceAccess, device.id)
      if (method === 'POST' && path.startsWith('/api/mcp-gateway/'))
        return yield* mcpGatewayRoute(request, path, agentDeviceAccess)
      if (method === 'POST' && path.startsWith('/api/leapfrog/'))
        return yield* leapfrogRoute(request, path, agentDeviceAccess)
      if (method === 'POST' && path.startsWith('/api/bot-intel/'))
        return yield* botIntelRoute(request, path, agentDeviceAccess)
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
        const listed = yield* serviceResult(s.deviceHosts.list(taskId, hostId, agentDeviceAccess))
        for (const entry of listed.devices) {
          const reservation = s.deviceReservations.get(entry.id)
          if (!reservation) continue
          let owner = reservation.ownerTaskId
          try {
            owner = s.store.taskSummary(reservation.ownerTaskId).title || reservation.ownerTaskId
          } catch {
            // Task may have been deleted or archived.
          }
          entry.reservation = {
            taskId: reservation.ownerTaskId,
            owner,
            expiresAt: reservation.expiresAt,
          }
        }
        return listed
      }
      if (method === 'POST' && path === '/api/previews/live-views') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Open live views from a paired human client.')
        const { taskId } = decode(
          mutableStruct({ taskId: idSchema }),
          yield* serviceResult(body(request)),
        )
        const task = s.store.taskSummary(taskId)
        const views = [
          { kind: 'browser', ...viewerControl(s.browsers).status(taskId) },
          {
            kind: 'devices',
            ...viewerControl(s.simulators).status(taskId),
            unavailable: s.deviceHosts.settings.get().enabled
              ? undefined
              : 'Device Hub is disabled.',
          },
          ...(task.bot?.desktop
            ? [
                {
                  kind: 'desktop',
                  ...s.computerUseBroker.botDesktops.status({
                    botId: taskId,
                    runtimeId: s.runtimeId,
                  }),
                },
              ]
            : []),
        ]
        return yield* serviceResult({ computer: hostname(), views })
      }
      if (method === 'POST' && path === '/api/previews/simulator/open') {
        const { taskId, id, hostId, generation } = decode(
          mutableStruct({
            taskId: idSchema,
            id: maxValue(minValue(Schema.String, 1), 500),
            hostId: Schema.optional(idSchema),
            generation: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request)),
        )
        requirePreviewTask(taskId)
        const resolvedDeviceId = s.deviceHosts.deviceId(id, hostId)
        const assertDeviceReservation = () => {
          if (!agentDeviceAccess) return
          if (generation !== undefined) {
            s.deviceReservations.assertControl(resolvedDeviceId, taskId, generation)
            return
          }
          const reservation = s.deviceReservations.get(resolvedDeviceId)
          if (reservation && reservation.ownerTaskId !== taskId) {
            s.deviceReservations.assertControl(resolvedDeviceId, taskId, -1)
          }
        }
        if (agentDeviceAccess) s.deviceHosts.assertAgentDevice(id, hostId)
        assertDeviceReservation()
        const result = yield* serviceResult(
          s.simulators.open(
            taskId,
            resolvedDeviceId,
            undefined,
            () => {
              authenticateRuntimeOperation(s, token)
              if (agentDeviceAccess) s.deviceHosts.assertAgentDevice(id, hostId)
              assertDeviceReservation()
            },
            run?.signal,
          ),
        )
        return yield* serviceResult({
          id: result.id,
          ticket: s.simulatorTickets.issue(token, result.id),
          viewerControl: true,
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
        const { taskId, id, input, generation } = decode(
          mutableStruct({
            taskId: idSchema,
            id: idSchema,
            input: simulatorInputSchema,
            generation: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request)),
        )
        requirePreviewTask(taskId)
        const assertInputReservation = (deviceId: string) => {
          if (!agentDeviceAccess) return
          if (generation !== undefined) {
            s.deviceReservations.assertControl(deviceId, taskId, generation)
            return
          }
          const reservation = s.deviceReservations.get(deviceId)
          if (reservation && reservation.ownerTaskId !== taskId) {
            s.deviceReservations.assertControl(deviceId, taskId, -1)
          }
        }
        if (agentDeviceAccess)
          yield* serviceResult(
            s.simulators.authorizeDevice(id, (deviceId) => {
              s.deviceHosts.assertAgentDevice(deviceId)
              assertInputReservation(deviceId)
            }),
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
              if (agentDeviceAccess) {
                const reservation = s.deviceReservations
                  .list()
                  .find((entry) => entry.ownerTaskId !== taskId && id.includes(entry.deviceId))
                if (reservation) {
                  s.deviceReservations.assertControl(reservation.deviceId, taskId, -1)
                }
              }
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
        const previousProfiles = s.preferences.get().browserProfiles
        if (expected && JSON.stringify(expected) !== JSON.stringify(previousProfiles))
          throw new HttpError(409, 'Browser profiles changed. Refresh the profiles and save again.')
        s.preferences.save({ browserProfiles: profiles })
        const currentShared = s.defaults.get().sharedBrowserProfiles ?? emptySharedBrowserProfiles()
        const diff = diffBrowserProfilesToShared({
          before: previousProfiles,
          after: profiles,
          shared: currentShared,
          now: Date.now(),
          createChangeId: randomUUID,
        })
        if (diff.changed) s.defaults.mergeBrowserProfiles(diff.shared)
        const status = yield* serviceResult(s.browsers.applyProfiles())
        return yield* serviceResult({ profiles: s.preferences.get().browserProfiles, ...status })
      }
      if (method === 'POST' && path === '/api/previews/browser/agent') {
        const rawBody = yield* serviceResult(body(request))
        const { taskId, command } = decode(agentBrowserRequestSchema, rawBody)
        const observationId =
          rawBody &&
          typeof rawBody === 'object' &&
          'observationId' in rawBody &&
          typeof (rawBody as { observationId?: unknown }).observationId === 'string'
            ? (rawBody as { observationId: string }).observationId
            : undefined
        const observationContext =
          rawBody &&
          typeof rawBody === 'object' &&
          'observationContext' in rawBody &&
          typeof (rawBody as { observationContext?: unknown }).observationContext === 'object' &&
          (rawBody as { observationContext?: unknown }).observationContext !== null
            ? (
                rawBody as {
                  observationContext: {
                    documentUrl?: string
                    viewportWidth?: number
                    viewportHeight?: number
                    targetFingerprint?: string
                  }
                }
              ).observationContext
            : undefined
        s.store.taskSummary(taskId)
        const authorize = () => {
          authenticateRuntimeOperation(s, token)
          s.store.taskSummary(taskId)
          s.browserTakeover.assertAgentAllowed(taskId)
        }
        s.browserTakeover.assertAgentAllowed(taskId)
        if (observationId && observationContext && run) {
          const check = s.observationGuard.verifyBeforeAction(observationId, {
            runId: run.runId,
            documentUrl: observationContext.documentUrl ?? '',
            viewportWidth: observationContext.viewportWidth ?? 0,
            viewportHeight: observationContext.viewportHeight ?? 0,
            ...(observationContext.targetFingerprint
              ? { targetFingerprint: observationContext.targetFingerprint }
              : {}),
          })
          if (!check.ok) {
            throw new HttpError(
              409,
              `Browser observation is stale (${check.reason}). Capture a fresh snapshot or screenshot before retrying.`,
            )
          }
        }
        if (command.action === 'upload') {
          if (!run) throw new HttpError(403, 'Browser uploads require an active agent run')
          return yield* serviceResult(uploadAgentBrowserFiles(s, taskId, command, authorize, run))
        }
        if (command.action === 'save_download')
          return yield* serviceResult(saveAgentBrowserDownload(s, taskId, command, authorize))
        if (command.action === 'batch') {
          return yield* serviceResult(
            runBrowserBatch(
              command.steps,
              (step) => {
                s.browserTakeover.assertAgentAllowed(taskId)
                if (step.action === 'upload') {
                  if (!run) throw new HttpError(403, 'Browser uploads require an active agent run')
                  return uploadAgentBrowserFiles(s, taskId, step, authorize, run)
                }
                return s.browsers.agentCommand(taskId, step, authorize)
              },
              authorize,
            ),
          )
        }
        return yield* serviceResult(s.browsers.agentCommand(taskId, command, authorize))
      }
      if (method === 'POST' && path === '/api/preview-tunnel/ticket') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Open preview tunnels from a paired human client.')
        const input = decode(
          previewTunnelTicketRequestSchema,
          yield* serviceResult(body(request, 8192)),
        )
        const host = input.host ?? '127.0.0.1'
        s.devices.authenticate(token)
        const runtimePort = request.socket.localPort ?? 0
        const guard = evaluatePreviewProxyAccess({
          targetPort: input.port,
          runtimePort,
          authenticatedDevice: true,
        })
        if (!guard.allowed) throw new HttpError(guard.statusCode, guard.reason)
        return {
          ticket: s.tickets.issue(token, JSON.stringify(['preview-tunnel', host, input.port])),
          port: input.port,
          host,
          cspHeader: guard.cspHeader,
        }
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
          targetId,
          profileId = 'default',
          url,
        } = decode(remoteBrowserOpenSchema, yield* serviceResult(body(request)))
        if (taskId !== STUDIO_BROWSER_SCOPE) s.store.taskSummary(taskId)
        if (targetId) {
          if (targetId.startsWith('desktop:')) {
            const info = yield* serviceResult(s.desktopBrowsers.open(targetId))
            return yield* serviceResult({
              ticket: s.browserTickets.issue(token, targetId, taskId),
              viewerControl: true,
              tabId,
              profileId,
              host: hostname(),
              ...(info.url ? { url: info.url } : {}),
              ...(info.title ? { title: info.title } : {}),
            })
          }
          const opened = yield* serviceResult(s.browsers.openStudioTarget(targetId, profileId, url))
          return yield* serviceResult({
            ticket: s.browserTickets.issue(token, opened.resourceId, taskId),
            viewerControl: true,
            tabId,
            profileId,
            host: hostname(),
            ...(opened.url ? { url: opened.url } : {}),
            ...(opened.title ? { title: opened.title } : {}),
          })
        }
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
          viewerControl: true,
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
      if (method === 'POST' && path === '/api/previews/browser/translate') {
        const raw = yield* serviceResult(body(request))
        if (!raw || typeof raw !== 'object')
          throw new HttpError(400, 'Expected translation payload')
        const { targetLanguage, segments } = raw as {
          targetLanguage?: unknown
          segments?: unknown
        }
        if (typeof targetLanguage !== 'string' || !Array.isArray(segments))
          throw new HttpError(400, 'Expected targetLanguage and segments array')
        const validSegments = segments.filter(
          (item): item is { id: number; text: string } =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as { id?: unknown }).id === 'number' &&
            typeof (item as { text?: unknown }).text === 'string',
        )
        return yield* s.titles.translatePageSegmentsEffect(targetLanguage, validSegments)
      }
      if (
        method === 'POST' &&
        (path === '/api/previews/browser/close' ||
          path === '/api/previews/browser/selection' ||
          path === '/api/previews/browser/find' ||
          path === '/api/previews/browser/activity' ||
          path === '/api/previews/browser/diagnostics')
      ) {
        const raw = yield* serviceResult(body(request))
        const search = path.endsWith('/find') ? decode(remoteBrowserFindSchema, raw) : undefined
        const resource = search ?? decode(remoteBrowserCloseSchema, raw)
        const { taskId, tabId, targetId, profileId = 'default' } = resource
        const whenIdle = 'whenIdle' in resource ? resource.whenIdle : undefined
        if (taskId !== STUDIO_BROWSER_SCOPE) s.store.taskSummary(taskId)
        if (targetId?.startsWith('desktop:')) {
          if (path.endsWith('/activity')) return yield* serviceResult({ active: false })
          if (path.endsWith('/diagnostics'))
            return yield* serviceResult({ logs: [], failedRequests: [] })
          if (path.endsWith('/close')) return yield* serviceResult({ ok: true, kept: true })
          throw new HttpError(409, 'This action is only available for runtime browser tabs.')
        }
        const resourceId = targetId
          ? s.browsers.resolveStudioTarget(targetId)
          : JSON.stringify(
              profileId === 'default'
                ? [taskId, tabId ?? null]
                : [taskId, tabId ?? null, profileId],
            )
        if (!resourceId) {
          if (path.endsWith('/activity')) return yield* serviceResult({ active: false })
          if (path.endsWith('/diagnostics'))
            return yield* serviceResult({ logs: [], failedRequests: [] })
          if (path.endsWith('/close')) return yield* serviceResult({ ok: true })
          throw new HttpError(404, 'Browser tab is no longer open on this computer.')
        }
        if (path.endsWith('/diagnostics')) {
          return yield* serviceResult(s.browsers.diagnostics(resourceId))
        }
        if (path.endsWith('/activity')) {
          const active = yield* serviceResult(s.browsers.activeMedia(resourceId))
          return yield* serviceResult({ active })
        }
        if (search) return yield* serviceResult(s.browsers.findText(resourceId, search))
        if (path.endsWith('/selection'))
          return yield* serviceResult(s.browsers.selection(resourceId))
        const closed = yield* serviceResult(
          s.browsers.close(resourceId, 'requested', targetId ? true : whenIdle),
        )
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
      if (isLabsRoute(method, path)) {
        return yield* labsRoute(request, url, method, path, agentDeviceAccess)
      }
      if (method === 'POST' && path === '/api/tasks/files/upload') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Uploading files requires a paired human client.')
        const rawLength = request.headers['content-length']
        const contentLength =
          typeof rawLength === 'string' && rawLength.trim() ? Number(rawLength) : undefined
        return yield* runtimeOperation(() =>
          s.serverUploads.uploadStream(
            {
              taskId: url.searchParams.get('taskId') ?? '',
              name: url.searchParams.get('name') ?? '',
              id: url.searchParams.get('id') || undefined,
              contentLength,
            },
            request,
          ),
        )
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
          yield* serviceResult(body(request, 8192)),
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
      if (method === 'POST' && path === '/api/peers/wake') {
        owner()
        s.peers.wake()
        return { ok: true }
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
                ? url.searchParams.get('collections') === '1'
                  ? '8'
                  : '7'
                : '6'
              : '5'
            : url.searchParams.get('format')
        const tasks =
          format === '4' || format === '5' || format === '6' || format === '7' || format === '8'
            ? syncTasks(url)
            : undefined
        const autoResume = url.searchParams.get('autoResume') === '1'
        const progress = url.searchParams.get('progress') === '1'
        const deflateFrames = url.searchParams.get('deflateFrames') === '1'
        const threadDeltas = format === '8' && url.searchParams.get('threadDeltas') === '1'
        const initialSync = autoResume
          ? decode(syncTicketRequestSchema, yield* serviceResult(body(request, 4096)))
          : undefined
        return {
          runtimeInstanceId: s.instanceId,
          ticket: s.tickets.issue(
            token,
            format === '8'
              ? 'runtime-sync-8'
              : format === '7'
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
            initialSync,
            progress,
            deflateFrames,
            threadDeltas,
          ),
          // The initial resume always ends with an ordered heartbeat for its final cursor.
          resumeHeartbeat: true,
          ...(autoResume ? { autoResume: true as const } : {}),
          ...(progress ? { progress: true as const } : {}),
          ...(deflateFrames ? { deflateFrames: true as const } : {}),
          ...(threadDeltas ? { threadDeltas: true as const } : {}),
          identityProbe: true as const,
          ...(format === '4' || format === '5' || format === '6' || format === '7' || format === '8'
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
        const checkpointMetadata = input.checkpoints === 'metadata'
        const defer = checkpointMetadata ? deferConversationPageCheckpoints : undefined
        const rawPage = input.recent
          ? s.store.recentHistory(
              input.id,
              input.before,
              input.recent.targetMessages,
              defer,
              checkpointMetadata,
            )
          : s.store.historyPage(input.id, input.before, true, checkpointMetadata)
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
      if (method === 'GET' && path === '/api/runtime/identity') {
        return {
          owner: device.owner,
          protocolVersion: RUNTIME_PROTOCOL_VERSION,
          runtimeId: s.runtimeId,
          runtimeInstanceId: s.instanceId,
          releaseVersion: process.env.DOVO_RELEASE_VERSION || undefined,
          releaseDistribution:
            process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop'
              ? 'desktop'
              : process.env.DOVO_SERVER_DISTRIBUTION === 'archive'
                ? 'archive'
                : 'source',
        }
      }
      if (
        method === 'GET' &&
        (path === '/api/fleet/overview' ||
          url.pathname + url.search === '/api/snapshot?scope=overview')
      ) {
        const snapshot = yield* runtimeSnapshot(s, device, true)
        return fleetOverview(
          s,
          device.id,
          snapshot,
          path === '/api/fleet/overview' ? (url.searchParams.get('after') ?? '') : undefined,
        )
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
              yield* serviceResult(body(request, 4096)),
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
          ('unattendedSpendLimitUsd' in input ||
            'unattendedSpendLimitOverrides' in input ||
            'exemptLocalModelsFromSpendLimit' in input)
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
        if (!settings.enableArtifacts) yield* serviceResult(s.checkpointApps.stopAll())
        if (!settings.enableRemoteDesktop && !s.remoteDesktop.status()?.botId)
          yield* serviceResult(s.remoteDesktop.stop())
        if (input && typeof input === 'object' && 'enableMcpConnectionPooling' in input) {
          s.mcpApps.onPoolingPreferenceChanged()
        }
        return yield* serviceResult({ ...settings, ...profileStatus })
      }
      if (method === 'POST' && path === '/api/commands/cua/computer-use') {
        return yield* serviceResult(s.computerUseBroker.inspect())
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/enroll') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        const input = decode(
          lockedUseEnrollRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        const deviceName =
          input.deviceName?.trim() ||
          s.devices.list().find((entry) => entry.id === device.id)?.name ||
          'Paired device'
        yield* serviceResult(s.lockedUseProvider.enroll(device.id, { ...input, deviceName }))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/unenroll') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        const input = decode(
          lockedUseUnenrollRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        const targetDeviceId = input.deviceId ?? device.id
        if (targetDeviceId !== device.id && !device.owner)
          throw new HttpError(403, 'Only the host can unenroll another paired device.')
        yield* serviceResult(s.lockedUseProvider.unenroll(targetDeviceId))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/approve') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        const input = decode(
          lockedUseApproveRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        yield* serviceResult(s.lockedUseProvider.approve(device.id, input))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/deny') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        const input = decode(
          lockedUseDenyRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        yield* serviceResult(s.lockedUseProvider.deny(device.id, input))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/challenge') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        const input = decode(
          lockedUseCreateChallengeRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        const challenge = yield* serviceResult(s.computerUseBroker.createManualChallenge(input))
        return yield* serviceResult({ challenge })
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/summary') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        yield* serviceResult(s.computerUseBroker.inspect('physical'))
        return yield* serviceResult(s.computerUseBroker.lockSummary())
      }
      if (method === 'POST' && path === '/api/commands/cua/locked-use/revoke') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Locked computer access requires a paired human client.')
        const input = decode(
          lockedUseRevokeRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        yield* serviceResult(s.lockedUseProvider.revoke(input))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path === '/api/commands/cua/action') {
        const input = decode(cuaActionRequest, yield* serviceResult(body(request)))
        if (
          input.action === 'locked-use-install' ||
          input.action === 'locked-use-uninstall' ||
          input.action === 'locked-use-status' ||
          input.action === 'locked-use-revoke'
        ) {
          if (agentDeviceAccess)
            throw new HttpError(403, 'Locked computer access setup requires a paired human client.')
          let output: string
          if (input.action === 'locked-use-install') {
            yield* serviceResult(s.lockedUseProvider.install())
            output = 'Locked computer access plug-in installed.'
          } else if (input.action === 'locked-use-uninstall') {
            yield* serviceResult(s.lockedUseProvider.uninstall())
            output = 'Locked computer access plug-in removed.'
          } else if (input.action === 'locked-use-revoke') {
            yield* serviceResult(
              s.lockedUseProvider.revoke({ reason: 'Revoked from Computer use settings.' }),
            )
            output = 'Locked computer access revoked.'
          } else {
            const status = yield* serviceResult(s.lockedUseProvider.status())
            output = status.error ?? `Locked computer access state: ${status.state}.`
          }
          const [check, computerUse] = yield* serviceResult(
            Promise.all([checkCua(input.path), s.computerUseBroker.inspect()]),
          )
          return yield* serviceResult({ output, check: { ...check, computerUse } })
        }
        const result = yield* serviceResult(cuaAction(input.path, input.action))
        const computerUse = yield* serviceResult(s.computerUseBroker.inspect())
        return yield* serviceResult({
          ...result,
          check: { ...result.check, computerUse },
        })
      }
      if (method === 'POST' && path === '/api/commands/cua/check') {
        const input = decode(cuaCheckRequest, yield* serviceResult(body(request)))
        const [check, computerUse] = yield* serviceResult(
          Promise.all([checkCua(input.path), s.computerUseBroker.inspect()]),
        )
        return yield* serviceResult({ ...check, computerUse })
      }
      if (method === 'POST' && path === '/api/commands/read')
        return yield* serviceResult({
          settings: s.commands.get(),
          defaultShell: defaultShell(),
        })
      if (method === 'POST' && path === '/api/commands/save') {
        const input = yield* serviceResult(body(request))
        const previous = s.commands.get()
        const checked =
          input !== null && typeof input === 'object' && 'before' in input && 'after' in input
        const settings = checked
          ? s.commands.saveChecked(
              preserveOmittedCommandFields(input.before, previous),
              preserveOmittedCommandFields(input.after, previous),
            )
          : s.commands.save(preserveOmittedCommandFields(input, previous))
        yield* serviceResult(
          Promise.all([
            s.displaySleepGuard.setEnabled(settings.cuaEnabled && settings.cuaPreventDisplaySleep),
            s.privateDesktop.setEnabled(settings.cuaEnabled && settings.cuaPrivateDesktop),
            s.lockedUseProvider.setEnabled(settings.cuaEnabled && settings.cuaLockedUseEnabled),
            ...(!settings.cuaEnabled
              ? [s.computerUseBroker.revokeAll('Computer use was disabled.')]
              : []),
          ]),
        )
        if (settings.cuaEnabled || previous.cuaEnabled) {
          yield* serviceResult(syncCuaDaemonForSettings(settings, previous))
        }
        return yield* serviceResult({
          settings,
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
      if (method === 'POST' && isRuntimeNetworkPath(path)) {
        return yield* runtimeNetworkRoute(request, path, {
          device,
          token,
          remoteAddress,
          agentDeviceAccess,
          peer,
          owner,
        })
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
        void s.lockedUseProvider.unenroll(id).catch(() => {})
        return yield* serviceResult({
          ok: true,
        })
      }
      if (
        method === 'POST' &&
        [
          '/api/usage/history/read',
          '/api/usage/wrapped',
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
      if (isCaptainsRoute(path)) return yield* captainsRoute(request, path, agentDeviceAccess)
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
      if (path.startsWith('/api/briefs/'))
        return yield* briefsRoute(request, path, token, agentDeviceAccess)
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
      if (method === 'POST' && path === '/api/scm/linear/issues/create') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Manage Linear issues from a paired human client.')
        const hasProject = (id: string) =>
          s.store
            .get()
            .repositories.some((project) => project.id === id && project.kind !== 'scratch')
        const input = decode(linearIssueCreateSchema, yield* serviceResult(body(request, 32_000)))
        return yield* runtimeOperation(() =>
          s.linearSettings.createIssueForSource(input, hasProject, () => {
            s.devices.authenticate(token)
          }),
        )
      }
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
      if (path === '/api/scm/set-upstream' && agentDeviceAccess)
        throw new HttpError(403, 'Choose an upstream from a paired human client.')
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
