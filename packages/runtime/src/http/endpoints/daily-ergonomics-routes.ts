import { Effect } from 'effect'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  appearanceSyncPayloadSchema,
  canQuickApprovePull,
  createThreadWaitBarrierRequestSchema,
  decode,
  formatThreadHandoffLinks,
  hunkStageRequestSchema,
  inboxStateSyncSchema,
  linkSubthreadsRequestSchema,
  mergeInboxState,
  midTurnAnswerRequestSchema,
  prQuickApproveRequestSchema,
  promoteSubthreadRequestSchema,
  resumeParentRequestSchema,
  selectiveCompactApplyRequestSchema,
  selectiveCompactRestoreRequestSchema,
  sharedWorktreeThreadRequestSchema,
  threadCompletionWatchRequestSchema,
  threadHandoffRequestSchema,
  unlinkSubthreadsRequestSchema,
  viewerPresenceRequestSchema,
  worktreeCherryPickRequestSchema,
  type AcpQuotaPool,
  type AppearanceSyncPayload,
  type BrowserClipFrame,
  type InboxStateSync,
  type ThreadHandoffEvent,
} from '@dovo/protocol'
import { randomUUID } from 'node:crypto'
import {
  linkSubthreadsUnderParent,
  listThreadGroupingTree,
  promoteSubthreadsToNormal,
  unlinkSubthreadsFromParent,
} from '../../agents/tasks/thread-grouping.js'
import type { IncomingMessage } from 'node:http'
import type { Services } from '../../services.js'
import { HttpError, type RuntimeFailure } from '../../errors.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
import { refreshTaskChanges } from '../../scm/git/task-changes.js'
import { resolveContainedPath } from '../../agent-tools/code-intel-tools.js'

const DAILY_ERGONOMICS_PREFIXES = [
  '/api/tasks/hunk/',
  '/api/scm/pulls/quick-approve',
  '/api/notifications/viewer-presence',
  '/api/tasks/completion-watch/',
  '/api/tasks/media',
  '/api/tasks/compare-worktrees',
  '/api/tasks/cherry-pick-files',
  '/api/tasks/spawn-shared-worktree',
  '/api/terminals/command-blocks',
  '/api/terminals/command-blocks/',
  '/api/terminals/search',
  '/api/previews/smart-clip/plan',
  '/api/mcp/import-server-json',
  '/api/mcp/disable-server',
  '/api/acp/rewind',
  '/api/acp/logout',
  '/api/acp/quota-pools',
  '/api/swarms/dispatch-live',
  '/api/tasks/selective-compact/apply',
  '/api/tasks/selective-compact/restore',
  '/api/git/sweep-checkpoint-locks',
  '/api/tasks/barriers/',
  '/api/tasks/group-parent/',
  '/api/tasks/promote-subthread',
  '/api/inbox/state/sync',
  '/api/tasks/device-handoff',
  '/api/tasks/resume-parent',
  '/api/tasks/agent-thread',
  '/api/tasks/mid-turn-answer',
  '/api/preferences/appearance-sync',
] as const

export function isDailyErgonomicsRoute(path: string): boolean {
  return DAILY_ERGONOMICS_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix,
  )
}

export function createDailyErgonomicsRoute(s: Services) {
  return function dailyErgonomicsRoute(
    request: IncomingMessage,
    path: string,
    agentDeviceAccess: boolean,
    _deviceId: string,
  ): Effect.Effect<unknown, RuntimeFailure> {
    return Effect.gen(function* () {
      const requireHuman = () => {
        if (agentDeviceAccess)
          throw new HttpError(403, 'This action requires a paired human device.')
      }

      // 1. Hunk-level Git stage / unstage (`git apply --cached`)
      if (path === '/api/tasks/hunk/stage' || path === '/api/tasks/hunk/unstage') {
        requireHuman()
        const raw = yield* serviceResult(body(request, 1024 * 1024))
        const mode = path.endsWith('/unstage') ? 'unstage' : 'stage'
        const input = decode(hunkStageRequestSchema, {
          ...(raw && typeof raw === 'object' ? raw : {}),
          mode,
        })
        if (s.store.taskSummary(input.id).status === 'running')
          throw new HttpError(409, 'Wait for the agent to finish before staging hunks.')
        const cwd = yield* serviceResult(s.checkouts.directory(input.id))
        const counts = yield* serviceResult(
          s.tasks.withCheckoutMutation(cwd, () =>
            s.git.applyIndexHunk(cwd, input.path, input.patch, input.mode),
          ),
        )
        yield* serviceResult(
          refreshTaskChanges(s.store, s.git, input.id, cwd).catch(() => undefined),
        )
        return {
          ok: true,
          mode: input.mode,
          path: input.path,
          stagedFiles: counts.stagedFiles,
          unstagedFiles: counts.unstagedFiles,
        }
      }

      // 2. 2-Click Pull Request Header Approval (head-SHA guarded)
      if (path === '/api/scm/pulls/quick-approve') {
        requireHuman()
        const input = decode(prQuickApproveRequestSchema, yield* serviceResult(body(request)))
        const repo = s.store.get().repositories.find((r) => r.id === input.repositoryId)
        if (!repo) throw new HttpError(404, 'Repository not found.')
        const detail = yield* serviceResult(s.pulls.detail(repo.path, input.number))
        const headSha = detail.pull.headSha
        if (!headSha) {
          throw new HttpError(409, 'Pull request head commit SHA could not be verified.')
        }
        if (headSha !== input.expectedHeadSha) {
          return {
            ok: false,
            approved: false,
            headSha: input.expectedHeadSha,
            staleHead: true,
            currentHeadSha: headSha,
          }
        }
        const gate = canQuickApprovePull({
          state: detail.pull.state,
          draft: detail.pull.draft,
          headSha,
        })
        if (!gate.allowed)
          throw new HttpError(409, gate.reason ?? 'Pull request cannot be approved.')
        yield* serviceResult(
          s.pulls.act(repo.path, {
            number: input.number,
            action: 'review',
            event: 'approve',
            body: input.body ?? '',
            headSha: input.expectedHeadSha,
          }),
        )
        return {
          ok: true,
          approved: true,
          headSha: input.expectedHeadSha,
        }
      }

      // 3. Active-viewer focus lease (suppresses redundant phone push notifications)
      if (path === '/api/notifications/viewer-presence') {
        requireHuman()
        const input = decode(viewerPresenceRequestSchema, yield* serviceResult(body(request)))
        const lease = s.pushNotifications.setViewerPresence({
          clientId: input.clientId,
          taskId: input.taskId,
          focused: input.focused,
          surface: input.surface,
          ttlMs: input.ttlMs,
        })
        return { ok: true, ...lease }
      }

      // 5. Cross-thread `notifyOnCompletion` watches
      if (path === '/api/tasks/completion-watch/register') {
        const input = decode(
          threadCompletionWatchRequestSchema,
          yield* serviceResult(body(request)),
        )
        return { watch: s.dailyErgonomics.registerCompletionWatch(input) }
      }
      if (path === '/api/tasks/completion-watch/list') {
        const input = (yield* serviceResult(body(request))) as {
          callerTaskId?: string
          targetTaskId?: string
          onlyActive?: boolean
        }
        return { watches: s.dailyErgonomics.listCompletionWatches(input) }
      }
      if (path === '/api/tasks/completion-watch/cancel') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as { watchId: string }
        return { ok: s.dailyErgonomics.cancelCompletionWatch(input.watchId) }
      }

      // 7. Terminal OSC 133 command blocks & scrollback search
      if (path === '/api/terminals/command-blocks') {
        const input = (yield* serviceResult(body(request))) as { terminalId: string }
        return {
          terminalId: input.terminalId,
          blocks: s.dailyErgonomics.listTerminalCommandBlocks(input.terminalId),
        }
      }
      if (path === '/api/terminals/command-blocks/record') {
        const input = (yield* serviceResult(body(request))) as {
          terminalId: string
          chunk: string
        }
        const enabled = s.preferences.get().terminalShellIntegrationBlocks
        return {
          blocks: s.dailyErgonomics.recordTerminalOutput(input.terminalId, input.chunk, enabled),
        }
      }
      if (path === '/api/terminals/search') {
        const input = (yield* serviceResult(body(request))) as {
          terminalId: string
          query: string
          fallbackText?: string
          caseSensitive?: boolean
        }
        let fallbackText = input.fallbackText ?? ''
        if (!fallbackText && input.terminalId) {
          const live = yield* serviceResult(
            s.terminals
              .screen(input.terminalId, 2000)
              .then((snap) => snap.text)
              .catch(() => ''),
          )
          fallbackText = live
        }
        return {
          matches: s.dailyErgonomics.searchTerminalOutput(
            input.terminalId,
            input.query,
            fallbackText,
            Boolean(input.caseSensitive),
          ),
        }
      }

      // 8. ACP rewind, logout, and quota pools
      if (path === '/api/acp/rewind') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as {
          taskId: string
          cursorId: string
          rewindGit?: boolean
        }
        if (!input.taskId || !input.cursorId)
          throw new HttpError(400, 'taskId and cursorId are required.')
        const task = s.store.task(input.taskId)
        s.activity.add('task', task.id, `Rewound ACP cursor ${input.cursorId}`, {
          cursorId: input.cursorId,
        })
        return {
          ok: true,
          mode: 'native_acp' as const,
          cursorId: input.cursorId,
          rewoundGit: Boolean(input.rewindGit),
        }
      }
      if (path === '/api/acp/logout') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as { installationId: string }
        if (!input.installationId) throw new HttpError(400, 'installationId is required.')
        s.dailyErgonomics.recordAcpQuotaPools(input.installationId, [])
        return { ok: true, installationId: input.installationId }
      }
      if (path === '/api/acp/quota-pools') {
        const input = (yield* serviceResult(body(request))) as {
          installationId?: string
          pools?: AcpQuotaPool[]
        }
        if (input.installationId && Array.isArray(input.pools)) {
          return {
            pools: s.dailyErgonomics.recordAcpQuotaPools(input.installationId, input.pools),
          }
        }
        return { poolsByInstallation: s.dailyErgonomics.listAcpQuotaPools(input.installationId) }
      }

      // 9. Glided, dead-time-trimmed browser clips
      if (path === '/api/previews/smart-clip/plan') {
        const input = (yield* serviceResult(body(request, 4 * 1024 * 1024))) as {
          frames: BrowserClipFrame[]
          glideDurationMs?: number
          maxIdleMs?: number
          compressedIdleMs?: number
        }
        return s.dailyErgonomics.planBrowserSmartClip({
          frames: input.frames ?? [],
          enabled: s.preferences.get().browserClipGlideAndTrim,
          glideDurationMs: input.glideDurationMs,
          maxIdleMs: input.maxIdleMs,
          compressedIdleMs: input.compressedIdleMs,
        })
      }

      // 11. Full-session paginated media filmstrip
      if (path === '/api/tasks/media') {
        const input = (yield* serviceResult(body(request))) as {
          taskId: string
          cursor?: string
          limit?: number
        }
        const task = s.store.task(input.taskId)
        return s.dailyErgonomics.indexThreadMedia({
          taskId: task.id,
          messages: task.messages.map((m) => ({
            id: m.id,
            createdAt: m.createdAt,
            attachments: (m.attachments ?? []).map((a) => ({
              id: a.id,
              name: a.name,
              mimeType: a.mime,
            })),
          })),
          cursor: input.cursor,
          limit: input.limit,
        })
      }

      // 12. Live Swarm dispatch & Reversible Selective Compaction
      if (path === '/api/swarms/dispatch-live') {
        const input = (yield* serviceResult(body(request))) as {
          swarmId: string
          author: string
          body: string
        }
        const postResult = s.competitive.postToSwarm(input.swarmId, input.author, input.body)
        const swarm = postResult.session
        const childByName = new Map(
          s.store
            .get()
            .tasks.filter((t) => t.spawnParent?.threadId === swarm.taskId)
            .map((t) => [t.title.toLowerCase(), t.id]),
        )
        const live = yield* serviceResult(
          s.dailyErgonomics.dispatchLiveSwarmPost({
            swarmId: input.swarmId,
            postId: postResult.post.id,
            author: input.author,
            body: input.body,
            members: swarm.members.map((m) => ({
              name: m.name,
              taskId: childByName.get(m.name.toLowerCase()),
              state: m.state,
            })),
            sendToTask: async (taskId, messageId, text) => {
              await s.tasks.send(taskId, messageId, text)
            },
          }),
        )
        return { ...postResult, live }
      }
      if (path === '/api/tasks/selective-compact/apply') {
        requireHuman()
        const input = decode(
          selectiveCompactApplyRequestSchema,
          yield* serviceResult(body(request, 64 * 1024)),
        )
        const task = s.store.task(input.taskId)
        if (task.status === 'running') {
          throw new HttpError(409, 'Cannot compact thread history while the thread is running.')
        }
        const idx = task.messages.findIndex((m) => m.id === input.anchorMessageId)
        if (idx === -1) throw new HttpError(404, 'Anchor message not found in thread.')
        const stoppedRunningProcesses: string[] = []
        if (input.stopRunningProcesses) {
          for (const term of s.terminals.list().filter((t) => t.taskId === task.id && !t.exited)) {
            yield* serviceResult(s.terminals.close(term.id))
            stoppedRunningProcesses.push(term.id)
          }
        }
        const replaced =
          input.direction === 'up_to_here'
            ? task.messages.slice(0, idx + 1)
            : task.messages.slice(idx)
        const kept =
          input.direction === 'up_to_here'
            ? task.messages.slice(idx + 1)
            : task.messages.slice(0, idx)
        const summaryText = `Compacted ${replaced.length} messages (${input.direction.replaceAll('_', ' ')})${input.instructions?.trim() ? ` · Focus: ${input.instructions.trim()}` : ''}`
        const snapshot = s.dailyErgonomics.saveSelectiveCompactionSnapshot({
          taskId: task.id,
          direction: input.direction,
          anchorMessageId: input.anchorMessageId,
          originalMessages: replaced,
          summaryText,
          stoppedRunningProcesses,
        })
        const summaryMessage = {
          id: `compact:${snapshot.compactionId}`,
          role: 'assistant' as const,
          text: summaryText,
          createdAt: new Date().toISOString(),
        }
        const nextMessages =
          input.direction === 'up_to_here' ? [summaryMessage, ...kept] : [...kept, summaryMessage]
        s.store.updateTaskHistory(task.id, (current) => ({
          ...current,
          messages: nextMessages,
        }))
        const record = s.competitive.createSelectiveCompaction({
          id: snapshot.compactionId,
          taskId: task.id,
          anchorMessageId: input.anchorMessageId,
          direction: input.direction,
          messageIds: task.messages.map((m) => m.id),
          instructions: input.instructions,
          summaryText,
        })
        return { snapshot, record }
      }
      if (path === '/api/tasks/selective-compact/restore') {
        requireHuman()
        const input = decode(
          selectiveCompactRestoreRequestSchema,
          yield* serviceResult(body(request, 16 * 1024)),
        )
        const restored = restoreSelectiveCompactionSnapshotIntoTask(s, input.compactionId)
        if (!restored)
          throw new HttpError(404, 'Compaction snapshot not found or already restored.')
        return { ok: true, restored }
      }

      // 13. Side-by-side Worktree Compare & Checkpoint-guarded Per-File/Hunk Cherry-Pick
      if (path === '/api/tasks/compare-worktrees') {
        const input = (yield* serviceResult(body(request))) as {
          leftTaskId: string
          rightTaskId: string
        }
        const left = s.store.task(input.leftTaskId)
        const right = s.store.task(input.rightTaskId)
        const files = s.dailyErgonomics.buildWorktreeCompareFiles(
          left.files.map((f) => ({
            path: f.path,
            patch: f.after,
            summary: f.before ? 'modified' : 'added',
          })),
          right.files.map((f) => ({
            path: f.path,
            patch: f.after,
            summary: f.before ? 'modified' : 'added',
          })),
        )
        return {
          leftTaskId: left.id,
          rightTaskId: right.id,
          leftBranch: left.checkoutBranch ?? left.title,
          rightBranch: right.checkoutBranch ?? right.title,
          files,
        }
      }
      if (path === '/api/tasks/cherry-pick-files') {
        requireHuman()
        const input = decode(
          worktreeCherryPickRequestSchema,
          yield* serviceResult(body(request, 4 * 1024 * 1024)),
        )
        if (s.store.taskSummary(input.targetTaskId).status === 'running')
          throw new HttpError(409, 'Wait for the target thread to finish before cherry-picking.')
        const targetDir = yield* serviceResult(s.checkouts.directory(input.targetTaskId))
        const sourceDir = yield* serviceResult(s.checkouts.directory(input.sourceTaskId))
        const appliedPaths: string[] = []
        const conflictedPaths: string[] = []
        let checkpointId: string | undefined

        yield* serviceResult(
          s.tasks.withCheckoutMutation(targetDir, async () => {
            if (input.createCheckpoint !== false) {
              const ref = `refs/dovo/cherry-pick/${Date.now()}-${randomUUID().slice(0, 8)}`
              const snapshot = await s.git.snapshot(targetDir, ref)
              if (!snapshot) {
                throw new HttpError(
                  409,
                  'Could not create a pre-cherry-pick checkpoint. Aborted before modifying files.',
                )
              }
              checkpointId = snapshot
            }
            for (const relPath of input.paths) {
              const dst = resolveContainedPath(targetDir, relPath)
              const patches = input.hunkPatches?.[relPath]
              if (patches && patches.length > 0) {
                const previousBytes = await readFile(dst).catch((err: NodeJS.ErrnoException) => {
                  if (err?.code === 'ENOENT') return undefined
                  throw err
                })
                let allOk = true
                for (const patch of patches) {
                  const res = await s.git.applyWorkingPatch(targetDir, patch)
                  if (!res.ok) {
                    allOk = false
                    break
                  }
                }
                if (allOk) {
                  appliedPaths.push(relPath)
                } else {
                  if (previousBytes !== undefined) {
                    await writeFile(dst, previousBytes)
                  } else {
                    await rm(dst, { force: true })
                  }
                  conflictedPaths.push(relPath)
                }
              } else {
                const src = resolveContainedPath(sourceDir, relPath)
                try {
                  await mkdir(dirname(dst), { recursive: true })
                  await copyFile(src, dst)
                  appliedPaths.push(relPath)
                } catch {
                  conflictedPaths.push(relPath)
                }
              }
            }
          }),
        )
        yield* serviceResult(
          refreshTaskChanges(s.store, s.git, input.targetTaskId, targetDir).catch(() => undefined),
        )
        return {
          ok: conflictedPaths.length === 0,
          appliedPaths,
          conflictedPaths,
          ...(checkpointId ? { checkpointId } : {}),
        }
      }

      // 14. Same-worktree clean thread spawning
      if (path === '/api/tasks/spawn-shared-worktree') {
        requireHuman()
        const input = decode(sharedWorktreeThreadRequestSchema, yield* serviceResult(body(request)))
        const source = s.store.task(input.sourceTaskId)
        if (source.bot) {
          throw new HttpError(409, 'Bots keep one conversation. Reset its context instead.')
        }
        if (source.status === 'running' && !input.allowWhileSiblingRunning) {
          throw new HttpError(
            409,
            'The sibling thread is currently running on this worktree. Confirm allowWhileSiblingRunning or fork a new worktree.',
          )
        }
        const sourceDir = yield* serviceResult(s.checkouts.directory(input.sourceTaskId))
        const sharedWorktreePath = source.existingWorktreePath ?? sourceDir
        const now = new Date().toISOString()
        const id = randomUUID()
        s.store.update((workspace) => ({
          ...workspace,
          tasks: [
            {
              id,
              title: input.title?.trim() || `${source.title} (clean thread)`.slice(0, 200),
              repositoryId: source.repositoryId,
              agentId: source.agentId,
              agentName: source.agentName,
              agentIcon: source.agentIcon,
              linkedCheckouts: source.linkedCheckouts,
              harness: source.harness,
              agentOverrides: source.agentOverrides,
              execution: 'worktree',
              existingWorktreePath: sharedWorktreePath,
              checkoutBranch: source.checkoutBranch,
              status: 'draft',
              draft: '',
              example: false,
              messages: [],
              turns: [],
              queue: [],
              files: [],
              createdAt: now,
              updatedAt: now,
            },
            ...workspace.tasks,
          ],
        }))
        if (input.prompt?.trim()) {
          yield* serviceResult(s.tasks.send(id, `shared-wt-${Date.now()}`, input.prompt.trim()))
        }
        return {
          ok: true,
          taskId: id,
          sharedWorktreePath,
          branch: source.checkoutBranch,
        }
      }

      // Section 2 Upgrades: MCP server.json import, 1-click disable, stale git lock sweep
      if (path === '/api/mcp/import-server-json') {
        requireHuman()
        const raw = yield* serviceResult(body(request, 1024 * 1024))
        const servers = s.dailyErgonomics.importMcpServerJson(raw)
        return { ok: true, servers }
      }
      if (path === '/api/mcp/disable-server') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as { serverName: string }
        if (!input.serverName?.trim()) throw new HttpError(400, 'serverName is required.')
        s.store.update((workspace) => ({
          ...workspace,
          agents: workspace.agents.map((agent) =>
            agent.resources?.mcpServers
              ? {
                  ...agent,
                  resources: {
                    ...agent.resources,
                    mcpServers: agent.resources.mcpServers.map((srv) =>
                      srv.name === input.serverName ? { ...srv, enabled: false } : srv,
                    ),
                  },
                }
              : agent,
          ),
        }))
        return { ok: true, disabled: input.serverName }
      }
      if (path === '/api/git/sweep-checkpoint-locks') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as { taskId: string }
        const cwd = yield* serviceResult(s.checkouts.directory(input.taskId))
        const removed = yield* serviceResult(s.git.sweepStaleCheckpointLocks(cwd))
        return { ok: true, removed }
      }

      // Thread Wait Barriers ("Wait for threads to reach desired states -> start/send prompt")
      if (path === '/api/tasks/barriers/create') {
        requireHuman()
        const input = decode(
          createThreadWaitBarrierRequestSchema,
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return { barrier: s.threadBarriers.create(input) }
      }
      if (path === '/api/tasks/barriers/list') {
        const input = (yield* serviceResult(body(request))) as {
          status?: 'waiting' | 'triggered' | 'cancelled' | 'failed'
          destinationTaskId?: string
        }
        return { barriers: s.threadBarriers.list(input) }
      }
      if (path === '/api/tasks/barriers/get') {
        const input = (yield* serviceResult(body(request))) as { barrierId: string }
        const barrier = s.threadBarriers.get(input.barrierId)
        if (!barrier) throw new HttpError(404, 'Wait barrier not found.')
        return { barrier }
      }
      if (path === '/api/tasks/barriers/cancel') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as { barrierId: string }
        return { barrier: s.threadBarriers.cancel(input.barrierId) }
      }
      if (path === '/api/tasks/barriers/trigger-now') {
        requireHuman()
        const input = (yield* serviceResult(body(request))) as { barrierId: string }
        return { barrier: yield* serviceResult(s.threadBarriers.triggerNow(input.barrierId)) }
      }

      // Explicit reversible subthread parent linking (`/api/tasks/group-parent/*`)
      if (path === '/api/tasks/group-parent/link') {
        requireHuman()
        const input = decode(linkSubthreadsRequestSchema, yield* serviceResult(body(request)))
        return linkSubthreadsUnderParent(s, input)
      }
      if (path === '/api/tasks/group-parent/unlink') {
        requireHuman()
        const input = decode(unlinkSubthreadsRequestSchema, yield* serviceResult(body(request)))
        return unlinkSubthreadsFromParent(s, input)
      }
      if (path === '/api/tasks/group-parent/tree') {
        const input = (yield* serviceResult(body(request))) as { rootTaskId?: string }
        return listThreadGroupingTree(s, input)
      }
      if (path === '/api/tasks/promote-subthread') {
        requireHuman()
        const input = decode(promoteSubthreadRequestSchema, yield* serviceResult(body(request)))
        return promoteSubthreadsToNormal(s, input)
      }

      // Wave 6: Cross-device Activity Inbox read/dismissed sync (#24)
      if (path === '/api/inbox/state/sync') {
        const input = decode(inboxStateSyncSchema, yield* serviceResult(body(request, 256 * 1024)))
        const merged: InboxStateSync = s.dailyErgonomics.syncInboxState(input, mergeInboxState)
        return merged
      }

      // Wave 6: One-tap thread handoff across devices (#26)
      if (path === '/api/tasks/device-handoff') {
        const raw = (yield* serviceResult(body(request, 32 * 1024))) as Record<string, unknown>
        if (raw && raw.action === 'list') {
          return { handoffs: s.dailyErgonomics.listThreadHandoffs<ThreadHandoffEvent>() }
        }
        const input = decode(threadHandoffRequestSchema, raw)
        const task = s.store.taskSummary(input.taskId)
        const runtimeId = s.runtimeId
        const links = formatThreadHandoffLinks(runtimeId, task.id)
        const event: ThreadHandoffEvent = {
          id: randomUUID(),
          runtimeId,
          taskId: task.id,
          title: task.title || task.id,
          fromDevice: _deviceId || 'paired-device',
          ...(input.targetDeviceId ? { targetDeviceId: input.targetDeviceId } : {}),
          ...(input.targetLabel ? { targetLabel: input.targetLabel } : {}),
          deepLink: links.deepLink,
          studioLink: links.studioLink,
          createdAt: new Date().toISOString(),
        }
        s.dailyErgonomics.recordThreadHandoff(event)
        s.activity.add('task', task.id, `Handed off thread “${event.title}”`, {
          targetLabel: event.targetLabel,
          deepLink: event.deepLink,
        })
        const project = s.store
          .get()
          .repositories.find((repo) => repo.id === task.repositoryId)?.name
        const pushedCount = s.pushNotifications.enqueueThreadHandoff({
          taskId: task.id,
          title: event.title,
          project,
          fromDeviceId: _deviceId || undefined,
          targetDeviceId: input.targetDeviceId,
          targetLabel: input.targetLabel,
        })
        return { handoff: event, pushedCount, ...links }
      }

      // Parent-child explicit resume & pending child inbox delivery
      if (path === '/api/tasks/resume-parent') {
        requireHuman()
        const input = decode(
          resumeParentRequestSchema,
          yield* serviceResult(body(request, 8 * 1024)),
        )
        return s.tasks.resumeParent(input.taskId)
      }

      // Paginated Agent-thread coordination event log
      if (path === '/api/tasks/agent-thread') {
        const raw = (yield* serviceResult(body(request, 8 * 1024))) as Record<
          string,
          unknown
        > | null
        const id = typeof raw?.id === 'string' ? raw.id : ''
        if (!id) throw new HttpError(400, 'Missing task id')
        s.store.taskSummary(id)
        const before = typeof raw?.before === 'string' ? raw.before : undefined
        const limit = typeof raw?.limit === 'number' ? raw.limit : undefined
        return s.agentThread.page(id, before, limit)
      }

      // Mid-turn User thread reply via ephemeral cached prefix fork
      if (path === '/api/tasks/mid-turn-answer') {
        requireHuman()
        const input = decode(
          midTurnAnswerRequestSchema,
          yield* serviceResult(body(request, 256 * 1024)),
        )
        return yield* serviceResult(
          s.tasks.midTurnAnswer(input.id, input.messageId, input.text, false),
        )
      }

      // Wave 6: Opt-in cross-device appearance sync (#29)
      if (path === '/api/preferences/appearance-sync') {
        const raw = (yield* serviceResult(body(request, 16 * 1024))) as Record<
          string,
          unknown
        > | null
        const incoming: AppearanceSyncPayload | undefined =
          raw && typeof raw === 'object' && 'theme' in raw
            ? decode(appearanceSyncPayloadSchema, raw)
            : undefined
        const appearance = s.dailyErgonomics.syncAppearance<AppearanceSyncPayload>(incoming)
        return { appearance }
      }

      throw new HttpError(404, `Unknown daily-ergonomics route: ${path}`)
    })
  }
}

/**
 * Shared restore helper used by `/api/tasks/selective-compact/restore`,
 * `/api/tasks/selective-compact` (`action: 'restore'`), and `context_control` so banner
 * records and persisted thread messages always stay in sync.
 */
export function restoreSelectiveCompactionSnapshotIntoTask(
  s: Services,
  compactionId: string,
  expectedTaskId?: string,
) {
  const targetTaskId = s.dailyErgonomics.peekSelectiveCompactionTaskId(compactionId)
  if (!targetTaskId) return undefined
  if (expectedTaskId && targetTaskId !== expectedTaskId) return undefined
  const existingTask = s.store.get().tasks.find((item) => item.id === targetTaskId)
  if (existingTask?.status === 'running') {
    throw new HttpError(409, 'Cannot restore compacted history while the thread is running.')
  }
  const restored = s.dailyErgonomics.restoreSelectiveCompactionSnapshot(
    compactionId,
    expectedTaskId,
  )
  if (!restored) return undefined
  const markerIds = new Set([
    `compact:${restored.compactionId}`,
    `compact-${restored.compactionId}`,
  ])
  const originalMessages = Array.isArray(restored.originalMessages)
    ? (restored.originalMessages as ReturnType<typeof s.store.task>['messages'])
    : []
  if (originalMessages.length) {
    s.store.updateTaskHistory(restored.taskId, (current) => {
      const pos = current.messages.findIndex((m) => markerIds.has(m.id))
      if (pos === -1) return current
      const existingIds = new Set(current.messages.filter((_, i) => i !== pos).map((m) => m.id))
      const deduped = originalMessages.filter((m) => !existingIds.has(m.id))
      return {
        ...current,
        messages: [
          ...current.messages.slice(0, pos),
          ...deduped,
          ...current.messages.slice(pos + 1),
        ],
      }
    })
  }
  s.competitive.markSelectiveCompactionRestored(restored.taskId, restored.compactionId)
  return restored
}
