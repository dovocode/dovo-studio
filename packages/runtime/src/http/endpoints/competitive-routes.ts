import type { IncomingMessage } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  artifactAnnotationsRequestSchema,
  buildHighlightRecordingPlan,
  classifyTerminalPasteRisk,
  computeAdaptiveCiPollIntervalMs,
  decode,
  editableApprovalReplySchema,
  evaluateAsyncHookExit,
  extractPluginMentions,
  linearWorkspacePlanSchema,
  localNeuralTtsConfigSchema,
  managedHookEntrySchema,
  modelsDevEntrySchema,
  mtlsClientCertConfigSchema,
  nonGitFolderActionSchema,
  orchestratorPresetSchema,
  osSandboxFilesystemPolicySchema,
  otlpExportConfigSchema,
  pluginSourcePolicySchema,
  redactAcpMcpHeaders,
  selectiveCompactionDirectionSchema,
  sidecarConfigSchema,
  smartApprovalTimeoutConfigSchema,
  validateLocalHostHeader,
  webMcpToolSchema,
  type AuditTrailRow,
  type AutomationRunAction,
  type BrowserRecordingKeyframe,
  type DynamicWorkflowRun,
  type SwarmMember,
} from '@dovo/protocol'
import { HttpError, type RuntimeFailure } from '../../errors.js'
import type { Services } from '../../services.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
import { assertSafeGitRef, sweepStaleCheckpointLocks } from '../../scm/git/hardened-git.js'
import { restoreSelectiveCompactionSnapshotIntoTask } from './daily-ergonomics-routes.js'

const COMPETITIVE_PREFIXES = [
  '/api/tasks/attachments/stage',
  '/api/approvals/edit-decide',
  '/api/approvals/timeout-config',
  '/api/approvals/withdraw-mcp',
  '/api/tasks/selective-compact',
  '/api/tasks/orchestrator-preset',
  '/api/tasks/carried-turn',
  '/api/tasks/plugin-mentions',
  '/api/artifacts/annotations',
  '/api/terminals/export-buffer',
  '/api/terminals/paste-check',
  '/api/previews/webmcp/',
  '/api/previews/recording-clips',
  '/api/workflows/dynamic/',
  '/api/swarms/',
  '/api/subagents/preserved',
  '/api/subagents/child-wakeups',
  '/api/bots/asks/',
  '/api/jobs/run-summary',
  '/api/sidecars/',
  '/api/runtime/user-profile',
  '/api/runtime/local-tts',
  '/api/diagnostics/audit-csv',
  '/api/diagnostics/otlp/',
  '/api/mcp/pool/',
  '/api/mcp/clear-rejected-auth',
  '/api/instructions/subdir-claim',
  '/api/acp/redact-headers',
  '/api/models/catalog-metadata',
  '/api/hooks/',
  '/api/plugins/source-policy',
  '/api/scm/linear-workspace-plan',
  '/api/scm/non-git-folder',
  '/api/scm/sweep-locks',
  '/api/scm/validate-ref',
  '/api/scm/ci-poll-interval',
  '/api/security/hardening',
] as const

export function isCompetitiveRoute(path: string): boolean {
  return COMPETITIVE_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix,
  )
}

export function createCompetitiveRoute(s: Services) {
  return function competitiveRoute(
    request: IncomingMessage,
    path: string,
    agentDeviceAccess: boolean,
    _deviceId: string,
  ): Effect.Effect<unknown, RuntimeFailure> {
    return Effect.gen(function* () {
      // #2 Background staged uploads
      if (path === '/api/tasks/attachments/stage') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          action?: 'list' | 'upsert'
          draftId: string
          clientAttachmentId?: string
          taskId?: string
          name?: string
          mimeType?: string
          sizeBytes?: number
          isDirectory?: boolean
          state?: 'uploading' | 'ready' | 'failed' | 'consumed'
          error?: string
        }
        if (input.action === 'list') {
          return { attachments: s.competitive.listStagedAttachments(input.draftId) }
        }
        return s.competitive.upsertStagedAttachment({
          clientAttachmentId: input.clientAttachmentId ?? '',
          draftId: input.draftId,
          taskId: input.taskId,
          name: input.name ?? 'attachment',
          mimeType: input.mimeType ?? 'application/octet-stream',
          sizeBytes: input.sizeBytes ?? 0,
          isDirectory: input.isDirectory,
          state: input.state ?? 'ready',
          error: input.error,
        })
      }

      // #4 Editable approval arguments (supports atomic edit+decide behind atomicEditApproveSupported)
      if (path === '/api/approvals/edit-decide') {
        if (agentDeviceAccess) throw new HttpError(403, 'Human device required to edit approvals.')
        const raw = yield* serviceResult(body(request, 32 * 1024))
        const input = decode(editableApprovalReplySchema, raw)
        const pending = s.approvals.list().find((item) => item.id === input.approvalId)
        if (input.applyDecision && !pending) {
          throw new HttpError(404, 'Approval is no longer pending.')
        }
        if (input.editedArgs) {
          s.approvals.recordEditedArgs(input.approvalId, input.editedArgs)
        }
        s.approvals.resetTimeouts(pending?.taskId ?? input.approvalId)
        if (input.applyDecision) {
          s.approvals.decide(input.approvalId, input.decision)
        }
        return {
          ok: true,
          approvalId: input.approvalId,
          editedArgs: input.editedArgs ?? {},
          ...(input.applyDecision ? { decided: true, decision: input.decision } : {}),
        }
      }

      // #15 Smart approval timeout config
      if (path === '/api/approvals/timeout-config') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          config?: unknown
        }
        if (input.config) {
          if (agentDeviceAccess) throw new HttpError(403, 'Human device required.')
          const valid = decode(smartApprovalTimeoutConfigSchema, input.config)
          return { config: s.competitive.setSmartApprovalTimeout(valid) }
        }
        return { config: s.competitive.getSmartApprovalTimeout() }
      }

      // #56 Auto-dismiss withdrawn MCP approvals
      if (path === '/api/approvals/withdraw-mcp') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          taskId?: string
          titlePrefix?: string
        }
        const taskId = typeof input.taskId === 'string' ? input.taskId.trim() : ''
        const titlePrefix = typeof input.titlePrefix === 'string' ? input.titlePrefix.trim() : ''
        if (!taskId && !titlePrefix) {
          throw new HttpError(400, 'Provide taskId or titlePrefix to withdraw MCP approvals.')
        }
        const withdrawn = s.approvals.withdrawMatching((a) => {
          if (taskId && a.taskId !== taskId) return false
          if (titlePrefix && !a.title.startsWith(titlePrefix)) return false
          return true
        })
        return { withdrawn }
      }

      // #6 Selective rewind compaction
      if (path === '/api/tasks/selective-compact') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          action?: 'list' | 'create' | 'restore'
          taskId: string
          compactionId?: string
          messageIds?: string[]
          anchorMessageId?: string
          direction?: unknown
          summaryText?: string
          instructions?: string
        }
        if (input.action === 'list') {
          return { records: s.competitive.listSelectiveCompactions(input.taskId) }
        }
        if (input.action === 'restore') {
          const compactionId = input.compactionId ?? ''
          restoreSelectiveCompactionSnapshotIntoTask(s, compactionId, input.taskId)
          return {
            record: s.competitive.restoreSelectiveCompaction(input.taskId, compactionId),
          }
        }
        const direction = decode(
          selectiveCompactionDirectionSchema,
          input.direction ?? 'up_to_here',
        )
        return s.competitive.createSelectiveCompaction({
          taskId: input.taskId,
          messageIds: input.messageIds ?? [],
          anchorMessageId: input.anchorMessageId ?? '',
          direction,
          summaryText: input.summaryText ?? '',
          instructions: input.instructions,
        })
      }

      // #32 Dual-model Orchestrator preset
      if (path === '/api/tasks/orchestrator-preset') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          scopeKey?: string
          preset?: unknown
        }
        if (input.preset) {
          if (agentDeviceAccess) throw new HttpError(403, 'Human device required.')
          const valid = decode(orchestratorPresetSchema, input.preset)
          return { preset: s.competitive.setOrchestratorPreset(valid, input.scopeKey) }
        }
        return { preset: s.competitive.getOrchestratorPreset(input.scopeKey) }
      }

      // #54 Carried-turn restart recovery & resumable lastSeenEventId
      if (path === '/api/tasks/carried-turn') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          action?: 'get' | 'record' | 'append_event' | 'replay'
          taskId: string
          runId?: string
          status?: 'working' | 'completed' | 'failed'
          lastEventId?: number
          storedAnswer?: string
          payload?: unknown
          lastSeenEventId?: number
        }
        if (input.action === 'record') {
          return {
            turn: s.competitive.recordCarriedTurn({
              taskId: input.taskId,
              runId: input.runId ?? 'run',
              status: input.status ?? 'working',
              lastEventId: input.lastEventId ?? 0,
              ...(input.storedAnswer !== undefined ? { storedAnswer: input.storedAnswer } : {}),
            }),
          }
        }
        if (input.action === 'append_event') {
          return { eventId: s.competitive.appendStreamEvent(input.taskId, input.payload) }
        }
        if (input.action === 'replay') {
          return {
            events: s.competitive.replayStreamEventsSince(input.taskId, input.lastSeenEventId ?? 0),
            turn: s.competitive.getCarriedTurn(input.taskId) ?? null,
          }
        }
        return { turn: s.competitive.getCarriedTurn(input.taskId) ?? null }
      }

      // #10 @plugin mention extraction
      if (path === '/api/tasks/plugin-mentions') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          text: string
          installedPlugins: string[]
        }
        return { plugins: extractPluginMentions(input.text ?? '', input.installedPlugins ?? []) }
      }

      // #26 HTML artifact annotations (#92 strict schema validation)
      if (path === '/api/artifacts/annotations') {
        const input = decode(
          artifactAnnotationsRequestSchema,
          yield* serviceResult(body(request, 32 * 1024)),
        )
        if (input.action === 'add') {
          if (!input.comment?.trim()) {
            throw new HttpError(400, 'Annotation comment cannot be empty.')
          }
          return {
            annotation: s.competitive.addArtifactAnnotation({
              artifactId: input.artifactId,
              selectedText: input.selectedText ?? '',
              selectorHint: input.selectorHint,
              comment: input.comment.trim(),
            }),
          }
        }
        return { annotations: s.competitive.listArtifactAnnotations(input.artifactId) }
      }

      // #25 Terminal buffer export & #28 CR paste risk check
      if (path === '/api/terminals/export-buffer') {
        const input = decode(
          Schema.Struct({
            terminalId: Schema.String,
            maxLines: Schema.optional(Schema.Number),
          }),
          yield* serviceResult(body(request, 8 * 1024)),
        )
        // The live transcript can outlast the smaller replay ring and knows about holder gaps.
        const transcript = s.terminals.readTranscript(input.terminalId)
        const snap = transcript ? undefined : s.round34.ptyReplay.getReplayBuffer(input.terminalId)
        let text =
          transcript?.text ?? Buffer.from(snap?.replayBase64 ?? '', 'base64').toString('utf8')
        const allLines = text ? text.split(/\r\n|\r|\n/) : []
        const maxLines =
          typeof input.maxLines === 'number' && Number.isFinite(input.maxLines)
            ? Math.min(5000, Math.max(50, Math.round(input.maxLines)))
            : undefined
        let truncated = transcript?.truncated ?? snap?.truncated ?? false
        if (maxLines && allLines.length > maxLines) {
          text = allLines.slice(-maxLines).join('\n')
          truncated = true
        }
        const lines = text ? text.split(/\r\n|\r|\n/).length : 0
        const info = s.terminals.list().find((item) => item.id === input.terminalId)
        return {
          export: {
            terminalId: input.terminalId,
            title: info?.customTitle || info?.title || `Terminal ${input.terminalId}`,
            lines,
            text,
            truncated,
            exportedAt: new Date().toISOString(),
          },
        }
      }

      if (path === '/api/terminals/paste-check') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          text: string
          bracketedPasteEnabled?: boolean
        }
        return classifyTerminalPasteRisk(input.text ?? '', input.bracketedPasteEnabled === true)
      }

      // #29 Browser Workspace WebMCP & #30 Highlight recording clips
      if (path === '/api/previews/webmcp/register') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          tabId: string
          tools: unknown[]
        }
        const tools = (input.tools ?? []).map((t) => decode(webMcpToolSchema, t))
        return { tools: s.competitive.registerWebMcpTools(input.tabId, tools) }
      }

      if (path === '/api/previews/webmcp/list') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { tabId: string }
        return { tools: s.competitive.listWebMcpTools(input.tabId) }
      }

      if (path === '/api/previews/recording-clips') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          keyframes: BrowserRecordingKeyframe[]
          idleThresholdMs?: number
        }
        return buildHighlightRecordingPlan(input.keyframes ?? [], input.idleThresholdMs)
      }

      // #33 Scriptable Dynamic Workflows (/run-workflow)
      if (path === '/api/workflows/dynamic/list') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { taskId?: string }
        return { workflows: s.competitive.listDynamicWorkflows(input.taskId) }
      }

      if (path === '/api/workflows/dynamic/create') {
        const input = (yield* serviceResult(body(request, 128 * 1024))) as {
          taskId: string
          title: string
          script: string
          phases: DynamicWorkflowRun['phases']
          agents: DynamicWorkflowRun['agents']
          savedTemplateName?: string
        }
        return { workflow: s.competitive.createDynamicWorkflow(input) }
      }

      if (path === '/api/workflows/dynamic/approve') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval required to run workflow scripts.')
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { id: string }
        const workflow = s.competitive.approveDynamicWorkflow(input.id)
        const targetTask = s.store
          .get()
          .tasks.find((task) => task.id === workflow.taskId && !task.archivedAt)
        let dispatched = false
        if (targetTask) {
          yield* serviceResult(
            s.tasks
              .send(
                workflow.taskId,
                `workflow-approve:${workflow.id}:${Date.now()}`,
                `Dynamic workflow "${workflow.title}" approved. Execute the approved workflow phases now.`,
              )
              .then(() => {
                dispatched = true
              })
              .catch(() => undefined),
          )
        }
        return { workflow, dispatched }
      }

      if (path === '/api/workflows/dynamic/resume') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { id: string }
        const result = s.competitive.resumeDynamicWorkflow(input.id)
        const targetTask = s.store
          .get()
          .tasks.find((task) => task.id === result.run.taskId && !task.archivedAt)
        let dispatched = false
        if (targetTask) {
          yield* serviceResult(
            s.tasks
              .send(
                result.run.taskId,
                `workflow-resume:${result.run.id}:${Date.now()}`,
                `Resume dynamic workflow "${result.run.title}" for agents: ${result.plan.rerunAgentIds.join(', ') || 'pending phases'}.`,
              )
              .then(() => {
                dispatched = true
              })
              .catch(() => undefined),
          )
        }
        return { ...result, dispatched }
      }

      // #34 Shared-Board Agent Swarms (/swarm)
      if (path === '/api/swarms/list') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { taskId?: string }
        return { swarms: s.competitive.listSwarms(input.taskId) }
      }

      if (path === '/api/swarms/create') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          taskId: string
          title: string
          members: SwarmMember[]
        }
        return { swarm: s.competitive.createSwarm(input) }
      }

      if (path === '/api/swarms/post') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          swarmId: string
          author: string
          body: string
        }
        return s.competitive.postToSwarm(input.swarmId, input.author, input.body)
      }

      if (path === '/api/swarms/swap-model') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          swarmId: string
          memberName: string
          model: string
        }
        return {
          swarm: s.competitive.swapSwarmMemberModel(input.swarmId, input.memberName, input.model),
        }
      }

      // #35 Preserved failed subagents & #36 Child completion wakeups
      if (path === '/api/subagents/preserved') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          action?: 'list' | 'preserve' | 'resume'
          parentTaskId?: string
          subagentId?: string
          role?: string
          failureReason?: string
          worktreePath?: string
          branch?: string
        }
        if (input.action === 'preserve') {
          return {
            subagent: s.competitive.preserveFailedSubagent({
              subagentId: input.subagentId ?? '',
              parentTaskId: input.parentTaskId ?? '',
              role: input.role ?? 'worker',
              failureReason: input.failureReason ?? 'failed',
              worktreePath: input.worktreePath,
              branch: input.branch,
            }),
          }
        }
        if (input.action === 'resume') {
          const subagent = s.competitive.markSubagentResumed(input.subagentId ?? '')
          let dispatched = false
          const targetTask = s.store
            .get()
            .tasks.find((task) => task.id === subagent.parentTaskId && !task.archivedAt)
          if (targetTask) {
            yield* serviceResult(
              s.tasks
                .send(
                  subagent.parentTaskId,
                  `subagent-resume:${subagent.subagentId}:${Date.now()}`,
                  `Resume preserved subagent "${subagent.role}" (${subagent.subagentId})${subagent.worktreePath ? ` in worktree ${subagent.worktreePath}` : ''}.`,
                )
                .then(() => {
                  dispatched = true
                })
                .catch(() => undefined),
            )
          }
          return { subagent, dispatched }
        }
        return { subagents: s.competitive.listPreservedSubagents(input.parentTaskId) }
      }

      if (path === '/api/subagents/child-wakeups') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          action?: 'list' | 'record'
          parentTaskId?: string
          childTaskId?: string
          outcome?: 'completed' | 'failed' | 'needs_input'
          summary?: string
          wokeParent?: boolean
        }
        if (input.action === 'record') {
          return {
            event: s.competitive.recordChildWakeup({
              childTaskId: input.childTaskId ?? '',
              parentTaskId: input.parentTaskId ?? '',
              outcome: input.outcome ?? 'completed',
              summary: input.summary ?? '',
              wokeParent: input.wokeParent ?? true,
            }),
          }
        }
        return { events: s.competitive.listChildWakeups(input.parentTaskId) }
      }

      // #38 Bot Asks Ledger & #39 Automation Run Summary
      if (path === '/api/bots/asks/list') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { botId?: string }
        return { asks: s.competitive.listBotAsks(input.botId) }
      }

      if (path === '/api/bots/asks/create') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          botId: string
          taskId: string
          prompt: string
        }
        return { ask: s.competitive.createBotAsk(input) }
      }

      if (path === '/api/bots/asks/update') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          id: string
          state: 'answered' | 'delivered' | 'dismissed'
          answerText?: string
        }
        return { ask: s.competitive.updateBotAsk(input.id, input.state, input.answerText) }
      }

      if (path === '/api/jobs/run-summary') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          action?: 'get' | 'save'
          runId: string
          automationId?: string
          actions?: AutomationRunAction[]
        }
        if (input.action === 'save') {
          return {
            summary: s.competitive.saveAutomationRunSummary(
              input.runId,
              input.automationId ?? '',
              input.actions ?? [],
            ),
          }
        }
        return { summary: s.competitive.getAutomationRunSummary(input.runId) ?? null }
      }

      // #40 Declarative Supervised Sidecars
      if (path === '/api/sidecars/list') {
        return { sidecars: s.competitive.listSidecars() }
      }

      if (path === '/api/sidecars/upsert') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human device required to trust/configure sidecars.')
        const raw = yield* serviceResult(body(request, 16 * 1024))
        const valid = decode(sidecarConfigSchema, raw)
        return s.competitive.upsertSidecar(valid)
      }

      if (path === '/api/sidecars/event') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          sidecarId: string
          event: unknown
        }
        return s.competitive.ingestSidecarEvent(input.sidecarId, input.event)
      }

      // #41 Host User Profile, #43 Local Neural TTS, #44 Audit CSV
      if (path === '/api/runtime/user-profile') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          aboutMe?: string
          globalAgentRules?: string
        }
        if (input.aboutMe !== undefined || input.globalAgentRules !== undefined) {
          if (agentDeviceAccess) throw new HttpError(403, 'Human device required.')
          const current = s.competitive.getHostUserProfile()
          return {
            profile: s.competitive.setHostUserProfile({
              aboutMe: input.aboutMe ?? current.aboutMe,
              globalAgentRules: input.globalAgentRules ?? current.globalAgentRules,
            }),
          }
        }
        return { profile: s.competitive.getHostUserProfile() }
      }

      if (path === '/api/runtime/local-tts') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { config?: unknown }
        if (input.config) {
          const valid = decode(localNeuralTtsConfigSchema, input.config)
          return { config: s.competitive.setLocalNeuralTtsConfig(valid) }
        }
        return { config: s.competitive.getLocalNeuralTtsConfig() }
      }

      if (path === '/api/diagnostics/audit-csv') {
        const input = (yield* serviceResult(body(request, 128 * 1024))) as {
          rows?: AuditTrailRow[]
        }
        const rows =
          Array.isArray(input.rows) && input.rows.length > 0
            ? input.rows
            : s.activity.list('', '', 0, '', false, 100).events.map((ev): AuditTrailRow => ({
                timestamp: ev.time,
                category: ev.kind,
                taskId: ev.scope,
                actor: 'runtime',
                action: ev.summary,
                outcome: 'recorded',
                detail: ev.payload.slice(0, 500),
              }))
        return { csv: s.competitive.exportAuditCsv(rows) }
      }

      // #58 Opt-in Local OTLP Exporter
      if (path === '/api/diagnostics/otlp/config') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { config?: unknown }
        if (input.config) {
          if (agentDeviceAccess) throw new HttpError(403, 'Human device required.')
          const valid = decode(otlpExportConfigSchema, input.config)
          return { config: s.competitive.setOtlpConfig(valid) }
        }
        return { config: s.competitive.otlp.getConfig() }
      }

      if (path === '/api/diagnostics/otlp/record') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          name: string
          canonicalModel?: string
          durationMs: number
          costUsd?: number
          contextWindowSize?: number
          error?: string
        }
        return { span: s.competitive.otlp.recordSpan(input) }
      }

      if (path === '/api/diagnostics/otlp/flush') {
        return yield* serviceResult(s.competitive.otlp.flush())
      }

      // #45 MCP Connection Pooling & #48 Clear Rejected Auth
      if (path === '/api/mcp/pool/config') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          serverId: string
          pool: boolean
        }
        s.mcpGateway.setPoolEnabled(input.serverId, input.pool)
        s.mcpApps.onPoolingPreferenceChanged()
        return { serverId: input.serverId, pool: s.mcpGateway.isPoolEnabled(input.serverId) }
      }

      if (path === '/api/mcp/pool/stats') {
        return { pools: s.mcpGateway.listPoolStats() }
      }

      if (path === '/api/mcp/clear-rejected-auth') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { serverId: string }
        return { cleared: s.mcpGateway.clearRejectedAuth(input.serverId) }
      }

      // #46 Lazy Subdirectory Instructions
      if (path === '/api/instructions/subdir-claim') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          sessionKey: string
          ancestorPaths?: string[]
          candidates: Array<{ path: string; content: string }>
        }
        return s.competitive.claimLazySubdirInstructions(
          input.sessionKey,
          input.ancestorPaths ?? [],
          input.candidates ?? [],
        )
      }

      // #47 ACP Header Redaction
      if (path === '/api/acp/redact-headers') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          headers: Array<{ name: string; value: string }>
        }
        return { headers: redactAcpMcpHeaders(input.headers ?? []) }
      }

      // #49 models.dev Catalog Metadata
      if (path === '/api/models/catalog-metadata') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          entries?: unknown[]
        }
        if (input.entries) {
          const valid = input.entries.map((e) => decode(modelsDevEntrySchema, e))
          return { models: s.competitive.upsertModelsDevEntries(valid) }
        }
        return { models: s.competitive.listModelsDevCatalog() }
      }

      // #50 Managed Hooks & Async Exit-Code-2 Evaluation
      if (path === '/api/hooks/list') {
        return { hooks: s.competitive.listManagedHooks() }
      }

      if (path === '/api/hooks/upsert') {
        if (agentDeviceAccess) throw new HttpError(403, 'Human device required to manage hooks.')
        const valid = decode(managedHookEntrySchema, yield* serviceResult(body(request, 16 * 1024)))
        return { hooks: s.competitive.upsertManagedHook(valid) }
      }

      if (path === '/api/hooks/remove') {
        if (agentDeviceAccess) throw new HttpError(403, 'Human device required to manage hooks.')
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { id: string }
        return { hooks: s.competitive.removeManagedHook(input.id) }
      }

      if (path === '/api/hooks/evaluate-exit') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          exitCode: number
          stderr?: string
          stdout?: string
        }
        return evaluateAsyncHookExit({
          exitCode: input.exitCode,
          stderr: input.stderr ?? '',
          stdout: input.stdout ?? '',
        })
      }

      // #52 Strict plugin.use Supply-Chain Policy
      if (path === '/api/plugins/source-policy') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          policy?: unknown
          verifySpec?: string
        }
        if (input.policy) {
          if (agentDeviceAccess) throw new HttpError(403, 'Human device required.')
          s.competitive.setPluginSourcePolicy(decode(pluginSourcePolicySchema, input.policy))
        }
        return {
          policy: s.competitive.getPluginSourcePolicy(),
          ...(input.verifySpec
            ? { verification: s.competitive.verifyPluginSource(input.verifySpec) }
            : {}),
        }
      }

      // #20, #23, #53, #55, #57 SCM & Security Helpers
      if (path === '/api/scm/linear-workspace-plan') {
        const plan = decode(
          linearWorkspacePlanSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        assertSafeGitRef(plan.branchName)
        return { plan }
      }

      if (path === '/api/scm/non-git-folder') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { action: unknown }
        return { action: decode(nonGitFolderActionSchema, input.action) }
      }

      if (path === '/api/scm/sweep-locks') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          gitDir: string
          maxAgeMs?: number
        }
        const removed = yield* serviceResult(
          sweepStaleCheckpointLocks(input.gitDir, input.maxAgeMs),
        )
        return { removed }
      }

      if (path === '/api/scm/validate-ref') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as { ref: string }
        return { safe: true, ref: assertSafeGitRef(input.ref) }
      }

      if (path === '/api/scm/ci-poll-interval') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          checksRunning: boolean
          recentlyChangedOrSwitched: boolean
        }
        return { intervalMs: computeAdaptiveCiPollIntervalMs(input) }
      }

      if (path === '/api/security/hardening') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          mtls?: unknown
          osSandboxFilesystem?: unknown
          codeMode?: { disableV8Jit: boolean }
          checkHostHeader?: string
        }
        if (input.mtls || input.osSandboxFilesystem || input.codeMode) {
          if (agentDeviceAccess) throw new HttpError(403, 'Human device required.')
          const current = s.competitive.getSecurityHardeningConfig()
          s.competitive.setSecurityHardeningConfig({
            mtls: input.mtls ? decode(mtlsClientCertConfigSchema, input.mtls) : current.mtls,
            osSandboxFilesystem: input.osSandboxFilesystem
              ? decode(osSandboxFilesystemPolicySchema, input.osSandboxFilesystem)
              : current.osSandboxFilesystem,
            codeMode: input.codeMode ?? current.codeMode,
          })
        }
        return {
          config: s.competitive.getSecurityHardeningConfig(),
          ...(input.checkHostHeader !== undefined
            ? { hostAllowed: validateLocalHostHeader(input.checkHostHeader) }
            : {}),
        }
      }

      throw new HttpError(404, `Unknown route: ${path}`)
    })
  }
}
