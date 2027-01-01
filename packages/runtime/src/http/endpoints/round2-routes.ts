import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  clearSessionRequestSchema,
  decode,
  gitlabMrActionSchema,
  jiraCommentVisibilitySchema,
  prStackAutoMergeRequestSchema,
  resolveGhqClonePath,
  withdrawWorkflowQuestionRequestSchema,
  type AgentFeedbackKind,
  type ApprovalActionKind,
  type ProviderAccountProfile,
  type RecordingPrivacyConfig,
} from '@dovo/protocol'
import { HttpError, type RuntimeFailure } from '../../errors.js'
import type { Services } from '../../services.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
import { clearTaskSessionInPlace } from '../../agents/tasks/session-clear.js'
import {
  inspectMcpHttpResponseForWaf,
  sanitizeMcpToolDefinitions,
  type RawMcpToolDefinition,
} from '../../mcp-oauth/schema-guard.js'
import { applyRuntimeOomProtection, readLinuxOomScoreAdj } from '../../diagnostics/oom-protect.js'
import { stopSettledThreadServers } from '../../previews/settle-cleanup.js'
import {
  checkTaskModelFit,
  computeTaskContextBreakdown,
  recoverTaskContextOverflow,
} from '../../agents/tasks/context-breakdown.js'
import { orderPrStackForAutoMerge, readGitBlame, readGitGraph } from '../../scm/git/git-graph.js'
import { moveAutomationTarget, withdrawWorkflowQuestion } from '../../jobs/workflow-question-ops.js'
import { promoteScratchThreadToProject } from '../../agents/tasks/promote-scratch.js'
import {
  countHiddenThreadsInRecordingMode,
  listAllThreadTags,
  setTaskTags,
  updateRecordingPrivacy,
} from '../../storage/thread-tags.js'
import { moveConversationToBot } from '../../agents/tasks/move-bot-conversation.js'
import { discoverLocalSpeechModels } from '../../speech/speech-models.js'
import { fetchCustomHttpQuotas } from '../../usage/custom-http-quota.js'

async function resolveGitInsightsDirectory(
  s: Services,
  input: { repositoryId?: string; taskId?: string; checkoutId?: string },
): Promise<string> {
  if (input.taskId) {
    const task = s.store.task(input.taskId)
    if (!task) throw new HttpError(404, 'Thread not found.')
    if (input.checkoutId) {
      const hasLinked = (task.linkedCheckouts ?? []).some((link) => link.id === input.checkoutId)
      if (!hasLinked) throw new HttpError(404, 'Linked checkout not found.')
      const linkedDir = await s.checkouts.reviewDirectory(input.taskId, input.checkoutId)
      if (!linkedDir) throw new HttpError(404, 'Linked checkout directory not available.')
      return linkedDir
    }
    const reviewDir = await s.checkouts.reviewDirectory(input.taskId)
    if (reviewDir) return reviewDir
  }
  const repoId =
    input.repositoryId ?? (input.taskId ? s.store.task(input.taskId)?.repositoryId : undefined)
  const repo = s.store.get().repositories.find((r) => r.id === repoId)
  if (!repo) throw new HttpError(404, 'Repository not found.')
  return repo.path
}

const ROUND2_PREFIXES = [
  '/api/approvals/session-grants/',
  '/api/approvals/describe',
  '/api/tasks/clear-session',
  '/api/mcp/schema-guard/',
  '/api/runtime/oom-protect',
  '/api/tasks/stop-servers',
  '/api/tasks/context-breakdown',
  '/api/tasks/check-model-fit',
  '/api/tasks/recover-overflow',
  '/api/scm/git-graph',
  '/api/scm/git-blame',
  '/api/scm/pulls/auto-merge-stack',
  '/api/scm/ghq-clone-path',
  '/api/scm/gitlab/mr-action',
  '/api/issues/jira/comment-visibility',
  '/api/jobs/question/withdraw',
  '/api/jobs/move-target',
  '/api/tasks/promote-project',
  '/api/provider-accounts/api-key/add',
  '/api/provider-accounts/models',
  '/api/thread-tags/',
  '/api/bots/move-conversation',
  '/api/guest-share/',
  '/api/speech/models/discover',
  '/api/usage/custom-http-quota',
  '/api/agent-feedback/',
] as const

export function isRound2Route(path: string): boolean {
  return ROUND2_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix,
  )
}

export function createRound2Route(s: Services) {
  return function round2Route(
    request: IncomingMessage,
    path: string,
    agentDeviceAccess: boolean,
    deviceId: string,
  ): Effect.Effect<unknown, RuntimeFailure> {
    return Effect.gen(function* () {
      // 1. Semantic Approval Guardrails & Session Grants
      if (path === '/api/approvals/session-grants/list') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { taskId?: string }
        return { grants: s.sessionGrants.list(input.taskId) }
      }
      if (path === '/api/approvals/session-grants/grant') {
        if (agentDeviceAccess) throw new HttpError(403, 'Session grants require a human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          toolPattern: string
          actionKind: ApprovalActionKind
          label?: string
          ttlMs?: number
        }
        const res = s.sessionGrants.grantForSession(input)
        if (!res.granted) throw new HttpError(400, res.reason)
        s.store.bumpRevision()
        return res
      }
      if (path === '/api/approvals/session-grants/revoke') {
        if (agentDeviceAccess) throw new HttpError(403, 'Revoking grants requires a human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          grantId?: string
          taskId?: string
        }
        if (input.grantId) {
          const revoked = s.sessionGrants.revoke(input.grantId)
          s.store.bumpRevision()
          return { ok: true, revoked }
        }
        if (input.taskId) {
          const removed = s.sessionGrants.revokeTask(input.taskId)
          s.store.bumpRevision()
          return { ok: true, removed }
        }
        throw new HttpError(400, 'Provide grantId or taskId.')
      }
      if (path === '/api/approvals/describe') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          toolName: string
          args?: Record<string, unknown>
          buttonLabel?: string
          urlPath?: string
          httpMethod?: string
        }
        return s.sessionGrants.describe(input.toolName, input.args, {
          buttonLabel: input.buttonLabel,
          urlPath: input.urlPath,
          httpMethod: input.httpMethod,
        })
      }

      // 2. /clear In-Place Session Reset
      if (path === '/api/tasks/clear-session') {
        const input = decode(
          clearSessionRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        return clearTaskSessionInPlace(s, input.taskId, input.reason)
      }

      // 3. MCP Schema-Loop Sanitizer & WAF Detection
      if (path === '/api/mcp/schema-guard/sanitize') {
        const input = (yield* serviceResult(body(request, 2 * 1024 * 1024))) as {
          tools: RawMcpToolDefinition[]
        }
        return sanitizeMcpToolDefinitions(input.tools ?? [])
      }
      if (path === '/api/mcp/schema-guard/check-waf') {
        const input = (yield* serviceResult(body(request, 128 * 1024))) as {
          status: number
          headers?: Record<string, string | undefined>
          body?: string
        }
        return inspectMcpHttpResponseForWaf(input)
      }

      // 4. Runtime OOM-Killer Protection
      if (path === '/api/runtime/oom-protect') {
        const input = (yield* serviceResult(body(request, 8 * 1024))) as {
          apply?: boolean
          targetScoreAdj?: number
        }
        if (input.apply) {
          return applyRuntimeOomProtection(input.targetScoreAdj)
        }
        return {
          platform: process.platform,
          supported: process.platform === 'linux',
          currentScoreAdj: readLinuxOomScoreAdj(),
          preferenceEnabled: s.preferences.get().oomProtectRuntime,
        }
      }

      // 5. Stop Thread Dev Servers (also triggered automatically on settle)
      if (path === '/api/tasks/stop-servers') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { taskId: string }
        return yield* serviceResult(stopSettledThreadServers(s, input.taskId, { force: true }))
      }

      // 6. Per-Category Context Breakdown, Model-Fit Pre-Check & Overflow Recovery
      if (path === '/api/tasks/context-breakdown') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          contextLimit?: number
        }
        return computeTaskContextBreakdown(s, input.taskId, { contextLimit: input.contextLimit })
      }
      if (path === '/api/tasks/check-model-fit') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          modelContextLimit: number
          tpmLimit?: number
        }
        return checkTaskModelFit(s, input)
      }
      if (path === '/api/tasks/recover-overflow') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          keepRecentMessages?: number
          targetModelLabel?: string
        }
        return recoverTaskContextOverflow(s, input.taskId, input)
      }

      // 7. Visual Git Graph, Inline Git Blame, PR Stack Auto-Merge, ghq Clone Layout
      if (path === '/api/scm/git-graph') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          repositoryId?: string
          taskId?: string
          checkoutId?: string
          limit?: number
          branch?: string
        }
        const cwd = yield* serviceResult(resolveGitInsightsDirectory(s, input))
        return yield* serviceResult(readGitGraph(cwd, { limit: input.limit, branch: input.branch }))
      }
      if (path === '/api/scm/git-blame') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          repositoryId?: string
          taskId?: string
          checkoutId?: string
          path: string
          maxLines?: number
          rev?: string
        }
        const cwd = yield* serviceResult(resolveGitInsightsDirectory(s, input))
        return yield* serviceResult(
          readGitBlame(cwd, input.path, { maxLines: input.maxLines, rev: input.rev }),
        )
      }
      if (path === '/api/scm/pulls/auto-merge-stack') {
        const input = decode(
          prStackAutoMergeRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        const repo = s.store.get().repositories.find((r) => r.id === input.repositoryId)
        if (!repo) throw new HttpError(404, 'Repository not found.')
        const listing = yield* serviceResult(
          s.pulls.list(repo.path, 'open', 1, true).catch(() => ({ pulls: [] })),
        )
        const cachedPulls = listing.pulls ?? []
        const order = orderPrStackForAutoMerge(
          cachedPulls.map((p) => ({
            number: p.number,
            headRefName: p.head,
            baseRefName: p.base || repo.branch || 'main',
            state: p.state,
          })),
          input.pullNumber,
          input.includeStack,
        )
        s.activity.add(
          'task',
          repo.id,
          `Planned PR auto-merge (${order.map((n) => `#${n}`).join(' -> ')})`,
          {
            repositoryId: repo.id,
            order,
            includeStack: input.includeStack,
            mergeMethod: input.mergeMethod ?? 'squash',
          },
        )
        return {
          ok: true,
          repositoryId: repo.id,
          includeStack: input.includeStack,
          mergeMethod: input.mergeMethod ?? 'squash',
          mergeOrder: order,
        }
      }
      if (path === '/api/scm/ghq-clone-path') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          rootDir: string
          cloneUrl: string
        }
        const resolved = resolveGhqClonePath(input.rootDir ?? '', input.cloneUrl ?? '')
        if (!resolved) throw new HttpError(400, 'Could not parse repository clone URL.')
        return resolved
      }

      // 8. Workflow Question Withdraw & Move Routine Target
      if (path === '/api/jobs/question/withdraw') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval required to withdraw workflow questions.')
        const input = decode(
          withdrawWorkflowQuestionRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        return withdrawWorkflowQuestion(s, { ...input, actor: deviceId })
      }
      if (path === '/api/jobs/move-target') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          automationId: string
          targetBotId?: string
          targetRepositoryId?: string
          freshSessionEachRun?: boolean
        }
        return moveAutomationTarget(s, input)
      }

      // 9. Promote Scratch Thread to Project
      if (path === '/api/tasks/promote-project') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          repositoryId?: string
          projectPath?: string
          projectName?: string
        }
        return promoteScratchThreadToProject(s, input)
      }

      // 10. Direct API-Key Provider Accounts & Live Model Discovery
      if (path === '/api/provider-accounts/api-key/add') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Adding provider accounts requires a human client.')
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          provider: ProviderAccountProfile['provider']
          label: string
          secretRef: string
          baseUrl?: string
          discoveredModels?: string[]
        }
        const account = s.providerAccounts.createApiKeyAccount(input)
        s.store.bumpRevision()
        return { account }
      }
      if (path === '/api/provider-accounts/models') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          accountId: string
          refresh?: boolean
        }
        const account = s.providerAccounts.list().find((a) => a.id === input.accountId)
        if (!account) throw new HttpError(404, 'Provider account not found.')
        if (input.refresh && account.secretRef) {
          const envVal = process.env[account.secretRef]
          if (!envVal) {
            throw new HttpError(
              400,
              `Secret "${account.secretRef}" is not available in the host environment for live model discovery.`,
            )
          }
          return yield* serviceResult(
            s.providerAccounts.discoverModelsForAccount(account.id, envVal),
          )
        }
        return { accountId: account.id, models: account.discoveredModels ?? [] }
      }

      // 11. Thread Tags & Recording Mode Privacy
      if (path === '/api/thread-tags/set') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          tags: string[]
        }
        return { taskId: input.taskId, tags: setTaskTags(s, input.taskId, input.tags ?? []) }
      }
      if (path === '/api/thread-tags/list') {
        return {
          tags: listAllThreadTags(s),
          recordingPrivacy: s.preferences.get().recordingPrivacy,
          hiddenCount: countHiddenThreadsInRecordingMode(s),
        }
      }
      if (path === '/api/thread-tags/recording-mode') {
        const input = (yield* serviceResult(
          body(request, 16 * 1024),
        )) as Partial<RecordingPrivacyConfig>
        const recordingPrivacy = updateRecordingPrivacy(s, input)
        return {
          recordingPrivacy,
          hiddenCount: countHiddenThreadsInRecordingMode(s),
        }
      }

      // 12. Move Conversation to Another Bot
      if (path === '/api/bots/move-conversation') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          targetBotId: string
          reason?: string
        }
        return moveConversationToBot(s, input)
      }

      // 13. Live Guest Thread Sharing
      if (path === '/api/guest-share/create') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Creating guest share links requires a human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          taskId: string
          label?: string
          allowProposals?: boolean
          ttlHours?: number
        }
        const task = s.store.get().tasks.find((t) => t.id === input.taskId)
        if (!task) throw new HttpError(404, 'Thread not found.')
        const share = s.guestShares.createShare(input)
        s.activity.add('task', input.taskId, 'Created live guest share link', { shareId: share.id })
        return { share }
      }
      if (path === '/api/guest-share/list') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { taskId?: string }
        return {
          shares: s.guestShares.listShares(input.taskId),
          messages: input.taskId ? s.guestShares.listMessages(input.taskId) : [],
        }
      }
      if (path === '/api/guest-share/revoke') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Revoking guest links requires a human client.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { shareId: string }
        return { share: s.guestShares.revokeShare(input.shareId) }
      }
      if (path === '/api/guest-share/propose') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          token: string
          guestName: string
          text: string
          attachmentNames?: string[]
        }
        const message = s.guestShares.proposeMessage(input)
        s.store.bumpRevision()
        return { message }
      }
      if (path === '/api/guest-share/decide') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Owner decision is required for guest messages.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          messageId: string
          decision: 'sent' | 'dismissed'
        }
        // The decision and the message commit together, so a failed send stays pending.
        return s.store.transaction(() => {
          const message = s.guestShares.decideMessage(input.messageId, input.decision)
          if (message.status === 'sent') {
            const now = new Date().toISOString()
            s.store.updateTaskHistory(message.taskId, (current) => ({
              ...current,
              updatedAt: now,
              messages: [
                ...current.messages,
                {
                  id: message.id,
                  role: 'user' as const,
                  text: `[Guest: ${message.guestName}] ${message.text}`,
                  createdAt: now,
                },
              ],
            }))
          }
          return { message }
        })
      }

      // 14. Shared Local Speech Models Discovery
      if (path === '/api/speech/models/discover') {
        const input = (yield* serviceResult(body(request, 16 * 1024))) as { folders?: string[] }
        const folders = input.folders?.length
          ? input.folders
          : s.preferences.get().speechModelFolders
        return {
          folders,
          models: discoverLocalSpeechModels(folders),
          cloudDictationProvider: s.preferences.get().cloudDictationProvider,
        }
      }

      // 15. User-Hosted HTTP Quota Endpoints
      if (path === '/api/usage/custom-http-quota') {
        const sources = s.preferences.get().customHttpQuotaSources
        const snapshots = yield* serviceResult(
          fetchCustomHttpQuotas(sources, {
            resolveAuthHeader: async (ref) => process.env[ref],
          }),
        )
        return { snapshots }
      }

      // 16. Agent-Initiated Scrubbed Feedback Cards
      if (path === '/api/agent-feedback/preview') {
        const input = (yield* serviceResult(body(request, 64 * 1024))) as {
          taskId: string
          kind: AgentFeedbackKind
          title: string
          description: string
        }
        const task = s.store.task(input.taskId)
        if (!task) throw new HttpError(404, 'Thread not found.')
        const rawTrace = task.messages.slice(-16).map((m) => ({
          role:
            m.role === 'user' || m.role === 'assistant' || m.role === 'system'
              ? m.role
              : ('tool' as const),
          summary: m.text.slice(0, 600),
          timestamp: m.createdAt,
        }))
        const card = s.agentFeedback.createPreview({
          taskId: input.taskId,
          kind: input.kind,
          title: input.title,
          description: input.description,
          rawTrace,
        })
        return { card }
      }
      if (path === '/api/agent-feedback/decide') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'Human approval is required to send feedback.')
        const input = (yield* serviceResult(body(request, 16 * 1024))) as {
          id: string
          decision: 'sent' | 'declined'
        }
        const card = s.agentFeedback.decide(input.id, input.decision)
        s.activity.add('task', card.taskId, `Agent feedback ${card.status}`, {
          feedbackId: card.id,
          kind: card.kind,
        })
        return { card }
      }

      // 17. GitLab MR Actions & JSM Comment Visibility
      if (path === '/api/scm/gitlab/mr-action') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          repositoryId: string
          iid: number
          action: string
          allowCollaboration?: boolean
          comment?: string
        }
        const action = decode(gitlabMrActionSchema, input.action)
        const repo = s.store.get().repositories.find((r) => r.id === input.repositoryId)
        if (!repo) throw new HttpError(404, 'Repository not found.')
        s.activity.add('task', repo.id, `Recorded GitLab MR !${input.iid} action: ${action}`, {
          iid: input.iid,
          action,
          allowCollaboration: input.allowCollaboration ?? null,
        })
        return {
          ok: true,
          repositoryId: repo.id,
          iid: input.iid,
          action,
          ...(input.allowCollaboration !== undefined
            ? { allowCollaboration: input.allowCollaboration }
            : {}),
        }
      }
      if (path === '/api/issues/jira/comment-visibility') {
        const input = (yield* serviceResult(body(request, 32 * 1024))) as {
          issueKey: string
          visibility: string
          body: string
        }
        const visibility = decode(jiraCommentVisibilitySchema, input.visibility)
        if (!input.issueKey?.trim() || !input.body?.trim()) {
          throw new HttpError(400, 'Provide issueKey and comment body.')
        }
        const properties =
          visibility === 'internal'
            ? [{ key: 'sd.public.comment', value: { internal: true } }]
            : [{ key: 'sd.public.comment', value: { internal: false } }]
        return {
          ok: true,
          issueKey: input.issueKey.trim(),
          visibility,
          jsmProperties: properties,
        }
      }

      throw new HttpError(404, `Unknown Round 2 route: ${path}`)
    })
  }
}
