import { decideBotSkill } from '../../agent-tools/bot-skills.js'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Effect } from 'effect'
import {
  botCreateSchema,
  botConversationArchiveRequestSchema,
  botAvatarGenerateSchema,
  botAvatarUploadSchema,
  botContextResetRequestSchema,
  botContextMessages,
  CURATED_BOT_TEMPLATES,
  defaultBotLookAroundConfig,
  emptyBotResources,
  mergeBotImportUpdate,
  taskIsWorking,
  taskSubagents,
  botLifecycleSchema,
  botUpdateSchema,
  botWakeupDeleteSchema,
  botWakeupSnoozeSchema,
  botWakeupToggleSchema,
  botWakeupTriggerSchema,
  botWakeupUpsertSchema,
  decode,
  SCRATCH_PROJECT_ID,
  uuidSchema,
  type Bot,
  type BotLookAroundConfig,
  type BotResources,
  type BotResult,
  type Task,
} from '@dovo/protocol'
import { isDeepStrictEqual } from 'node:util'
import { RuntimeServices } from '../../runtime-services.js'
import type { Services } from '../../services.js'
import { HttpError, runtimeOperation } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { startThreadEffect, threadStartAcknowledgement } from './thread-start.js'
import { botAvatarPreview } from '../../agents/tasks/bot-avatar.js'
import { scanLocalBotImport } from '../../agents/tasks/bot-import.js'
import { runBotLookAround } from '../../agents/tasks/bot-look-around-runner.js'
import { startActiveBotMentionHandoff } from '../../agents/tasks/bot-room-fanout.js'
import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '@dovo/protocol'

const isEmpty = (resources: BotResources) =>
  !resources.mcpServers.length &&
  !resources.skills.length &&
  !resources.disabledMcpServers.length &&
  !resources.disabledSkills.length
const stale = () =>
  new HttpError(409, 'This Bot changed on its computer. Review it before saving.', {
    mutationRejected: true,
  })

/** Literal MCP credentials leave the host only as stored-secret references, also in
 * mutation receipts. */
function result(s: Services, id: string): BotResult {
  const bot = s.store.taskSummary(id).bot
  if (!bot) throw new HttpError(404, 'Bot not found', { mutationRejected: true })
  return threadStartAcknowledgement(s, { id, bot: s.store.publicValue(bot) as Bot })
}
type BotFields = Pick<Bot, 'role' | 'responsibilities' | 'state'> & {
  resources?: BotResources | undefined
  avatar?: string | undefined
  backupAgentId?: string | undefined
  backupAgentIds?: string[] | undefined
  autoRunOnMention?: boolean | undefined
  lookAround?: BotLookAroundConfig | undefined
}

/** Change one Bot under compare-and-set. A replay whose outcome already holds succeeds. */
function change(
  s: Services,
  id: string,
  expectedRevision: string | undefined,
  next: (bot: Bot) => BotFields,
) {
  s.store.transaction(() => {
    const bot = s.store.get().tasks.find((task) => task.id === id)?.bot
    if (!bot) throw new HttpError(404, 'Bot not found', { mutationRejected: true })
    const wanted = {
      backupAgentId: bot.backupAgentId,
      backupAgentIds: bot.backupAgentIds,
      autoRunOnMention: bot.autoRunOnMention,
      lookAround: bot.lookAround,
      ...next(bot),
    }
    if (
      wanted.role === bot.role &&
      wanted.responsibilities === bot.responsibilities &&
      wanted.state === bot.state &&
      wanted.avatar === bot.avatar &&
      wanted.backupAgentId === bot.backupAgentId &&
      isDeepStrictEqual(wanted.backupAgentIds ?? null, bot.backupAgentIds ?? null) &&
      Boolean(wanted.autoRunOnMention) === Boolean(bot.autoRunOnMention) &&
      isDeepStrictEqual(wanted.lookAround ?? null, bot.lookAround ?? null) &&
      isDeepStrictEqual(wanted.resources ?? null, bot.resources ?? null)
    )
      return
    if (expectedRevision !== undefined && expectedRevision !== bot.revision) throw stale()
    s.store.updateTask(id, (task) => ({
      ...task,
      bot: {
        ...bot,
        ...wanted,
        ...(wanted.resources ? {} : { resources: undefined }),
        revision: randomUUID(),
        updatedAt: new Date().toISOString(),
      },
    }))
    s.activity.add(
      'task',
      id,
      wanted.state !== bot.state
        ? wanted.state === 'paused'
          ? 'Bot paused'
          : 'Bot resumed'
        : isDeepStrictEqual(wanted.resources ?? null, bot.resources ?? null)
          ? 'Bot responsibilities updated'
          : 'Bot MCP servers and skills updated',
    )
  })
}

/** Human-only Bot identity changes. Harness and permission settings stay ordinary thread
 * settings; run tokens never reach these routes. */
export function botsRoute(request: IncomingMessage, path: string, agentAccess: boolean) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (agentAccess) throw new HttpError(403, 'Bots are managed from a paired human client.')
      const value = yield* serviceResult(
        body(request, path === '/api/bots/avatar/upload' ? 8 * 1024 * 1024 : 256 * 1024),
      )
      if (path === '/api/bots/skill-proposal/decide') return decideBotSkill(s, value)
      if (path === '/api/bots/avatar/upload') {
        const input = decode(botAvatarUploadSchema, value)
        const task = s.store.taskSummary(input.id)
        if (!task.bot || task.replica || task.archivedAt) throw new HttpError(404, 'Bot not found.')
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.data))
          throw new HttpError(400, 'Invalid image data.')
        return yield* serviceResult(botAvatarPreview(Buffer.from(input.data, 'base64')))
      }
      if (path === '/api/bots/avatar/generate')
        return yield* serviceResult(s.botAvatars.generate(value))
      if (path === '/api/bots/avatar/cancel') {
        const input = decode(botAvatarGenerateSchema, value)
        s.botAvatars.cancel(input.id, input.requestId)
        return { ok: true }
      }
      if (path === '/api/bots/archive-conversation') {
        const input = decode(botConversationArchiveRequestSchema, value)
        return yield* runtimeOperation(() => {
          s.store.transaction(() => {
            const task = s.store.task(input.id)
            const bot = task.bot
            if (!bot || task.replica || task.archivedAt) throw new HttpError(404, 'Bot not found.')
            if (
              s.store
                .get()
                .tasks.some(
                  (saved) =>
                    saved.botConversation?.botId === input.id &&
                    saved.botConversation.requestRevision === input.expectedRevision,
                )
            )
              return
            if (bot.revision !== input.expectedRevision) throw stale()
            if (task.messages.at(-1)?.id !== input.expectedLastMessageId)
              throw new HttpError(
                409,
                'This conversation changed. Review it before starting a new conversation.',
              )
            if (
              taskIsWorking(task) ||
              task.queue?.length ||
              task.subagentInbox?.length ||
              taskSubagents(task, s.store.get().tasks, true).length
            ) {
              throw new HttpError(
                409,
                'Finish or stop current work and clear the queue before starting a new conversation.',
              )
            }
            s.tasks.requireIdle(task.id)
            if (!task.messages.length)
              throw new HttpError(409, 'This conversation is already empty.')
            const id = randomUUID()
            const at = new Date().toISOString()
            const revision = randomUUID()
            const archive: Task = {
              ...task,
              id,
              status: 'done',
              createdAt: at,
              title: `${task.title} · ${at.slice(0, 16).replace('T', ' ')} UTC`,
              bot: undefined,
              botConversation: { botId: task.id, requestRevision: input.expectedRevision },
              archivedAt: at,
              pinned: false,
              draft: '',
              draftAttachments: undefined,
              draftConsumption: undefined,
              sessionId: undefined,
              sessionAgentId: undefined,
              scheduledMessages: undefined,
              spendPause: undefined,
              threadWatches: undefined,
              watchCounts: undefined,
              subagents: undefined,
              workflows: undefined,
              pendingHarness: undefined,
              messages: task.messages.map((message) => ({
                ...message,
                ...(message.attachments?.length
                  ? {
                      attachments: s.attachments.copy(
                        task.id,
                        id,
                        message.attachments.map((file) => file.id),
                      ),
                    }
                  : {}),
              })),
            }
            s.store.update((workspace) => ({ ...workspace, tasks: [...workspace.tasks, archive] }))
            s.store.updateTaskHistory(task.id, (current) => ({
              ...current,
              status: 'draft',
              messages: [],
              turns: [],
              files: [],
              sessionId: undefined,
              sessionAgentId: undefined,
              consumedMessageIds: undefined,
              contextUsage: undefined,
              runAttempt: undefined,
              activeRunId: undefined,
              runPhase: undefined,
              preparation: undefined,
              queuePaused: undefined,
              archived: undefined,
              settledAt: undefined,
              snoozedUntil: undefined,
              pendingHarness: current.pendingHarness
                ? { ...current.pendingHarness, botRevision: revision }
                : undefined,
              harnessHandoff: undefined,
              compactions: undefined,
              nativeTodos: undefined,
              nativeGoal: undefined,
              nativeGoalSupported: undefined,
              threadActions: undefined,
              sideChats: undefined,
              error: undefined,
              activity: undefined,
              lastPromptAt: undefined,
              lastViewedTurnId: undefined,
              draftConsumption: undefined,
              quotaContinuation: undefined,
              restartRecovery: undefined,
              failureVersion: undefined,
              fileReviewVersion: undefined,
              fileReviewVersions: undefined,
              historyBefore: undefined,
              historyTotals: undefined,
              historyRevision: (current.historyRevision ?? 0) + 1,
              bot: {
                ...bot,
                conversationArchivedAt: at,
                contextResets: undefined,
                compaction: undefined,
                revision,
                updatedAt: at,
              },
            }))
            s.activity.archiveConversation(task.id, id)
            s.activity.add('task', task.id, 'Bot conversation archived', { archiveId: id })
          })
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/reset-context') {
        const input = decode(botContextResetRequestSchema, value)
        return yield* runtimeOperation(() => {
          s.store.transaction(() => {
            const task = s.store.task(input.id)
            const bot = task.bot
            if (!bot || task.replica || task.archivedAt) throw new HttpError(404, 'Bot not found.')
            // An exact replay must not exclude messages sent after the first reset.
            if (
              bot.contextResets?.some(
                (reset) =>
                  reset.turnId === input.turnId && reset.requestRevision === input.expectedRevision,
              )
            )
              return
            if (bot.revision !== input.expectedRevision) throw stale()
            if (
              taskIsWorking(task) ||
              task.queue?.length ||
              taskSubagents(task, s.store.get().tasks, true).length > 0
            )
              throw new HttpError(
                409,
                'Finish or stop current work and clear the queue before resetting context.',
              )
            const turn = task.turns?.find((turn) => turn.id === input.turnId)
            if (!turn || turn.status === 'running')
              throw new HttpError(404, 'Finished reply not found.')
            if (
              !botContextMessages(task.messages, bot).some(
                (message) => message.id === turn.assistantId,
              )
            )
              throw new HttpError(409, 'Choose a reply in the current context.')
            const through = task.messages.at(-1)?.id
            if (!through || !turn.assistantId) throw new HttpError(409, 'No conversation to reset.')
            s.store.updateTask(task.id, (current) => ({
              ...current,
              sessionId: undefined,
              sessionAgentId: undefined,
              consumedMessageIds: undefined,
              contextUsage: undefined,
              runAttempt: undefined,
              bot: {
                ...bot,
                revision: randomUUID(),
                updatedAt: new Date().toISOString(),
                contextResets: [
                  ...(bot.contextResets ?? []),
                  {
                    requestRevision: input.expectedRevision,
                    turnId: turn.id,
                    afterMessageId: turn.assistantId,
                    throughMessageId: through,
                    at: new Date().toISOString(),
                  },
                ],
              },
            }))
            s.activity.add('task', task.id, 'Bot context reset', { turnId: turn.id })
          })
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/create') {
        const input = decode(botCreateSchema, value)
        // Bots are standalone assistants. The runtime, not hidden controls, keeps them out
        // of projects; the internal no-project workspace backs their thread.
        const task = input.createTask
        if (
          task.repositoryId !== SCRATCH_PROJECT_ID ||
          task.execution === 'worktree' ||
          task.autoProject ||
          task.autoProjectExecution ||
          task.setupCommand ||
          task.existingWorktreePath ||
          task.worktreeBaseBranch ||
          task.worktreeIncludeChanges ||
          task.submodules
        )
          throw new HttpError(400, 'A Bot is standalone. Create it without a project.', {
            mutationRejected: true,
          })
        yield* startThreadEffect(s, {
          messageId: input.requestId,
          createTask: input.createTask,
          bot: { role: input.role, responsibilities: input.responsibilities },
        })
        if (input.templateId) {
          const template = CURATED_BOT_TEMPLATES.find((t) => t.id === input.templateId)
          if (template) {
            yield* runtimeOperation(() => {
              const botId = input.createTask.id
              s.store.transaction(() => {
                const currentTask = s.store.task(botId)
                const currentBot = currentTask.bot
                if (!currentBot) return
                const starterSkills = template.starterSkills.map((sk) => ({
                  name: sk.name,
                  description: sk.description,
                  content: sk.content,
                  enabled: true,
                }))
                const nextResources: BotResources = currentBot.resources
                  ? {
                      ...currentBot.resources,
                      skills: [
                        ...currentBot.resources.skills,
                        ...starterSkills.filter(
                          (sk) => !currentBot.resources!.skills.some((e) => e.name === sk.name),
                        ),
                      ],
                    }
                  : { ...emptyBotResources(), skills: starterSkills }
                const lookAround = template.lookAroundPreset
                  ? {
                      ...defaultBotLookAroundConfig('UTC'),
                      enabled: false,
                      schedule: template.lookAroundPreset.schedule,
                      focus: template.lookAroundPreset.focus,
                    }
                  : currentBot.lookAround
                const nowIso = new Date().toISOString()
                s.store.updateTask(botId, (existing) => ({
                  ...existing,
                  draft: existing.draft.trim() ? existing.draft : template.firstChatPrompt,
                  bot: {
                    ...currentBot,
                    resources: isEmpty(nextResources) ? undefined : nextResources,
                    lookAround,
                    revision: randomUUID(),
                    updatedAt: nowIso,
                  },
                }))
              })
              const defaultTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
              for (const routine of template.starterRoutines) {
                const existingWakeups = s.botWakeups.list(botId)
                if (existingWakeups.some((w) => w.label === routine.name)) continue
                const isMonitor =
                  template.id === 'mcp-watcher' ||
                  /\b(watch|poll|suppress|no-change|monitor)\b/i.test(
                    `${routine.name} ${routine.objective}`,
                  )
                try {
                  s.botWakeups.upsert(
                    botId,
                    {
                      label: routine.name,
                      prompt: routine.objective,
                      kind: 'recurring',
                      schedule: routine.schedule,
                      timezone: defaultTimezone,
                      enabled: false,
                      skipIfBusy: true,
                      ...(isMonitor ? { onlyOnChange: true } : {}),
                    },
                    'human',
                  )
                } catch {
                  // Ignore invalid/duplicate starter routine schedule without aborting Bot creation.
                }
              }
              s.activity.add('task', botId, `Applied starter template: ${template.name}`)
            })
          }
        }
        return yield* runtimeOperation(() => result(s, input.createTask.id))
      }
      if (path === '/api/bots/update') {
        const input = decode(botUpdateSchema, s.store.restoreSecrets(value))
        const avatar =
          typeof input.avatar === 'string'
            ? (yield* serviceResult(
                botAvatarPreview(
                  Buffer.from(input.avatar.slice(input.avatar.indexOf(',') + 1), 'base64'),
                ),
              )).avatar
            : input.avatar
        return yield* runtimeOperation(() => {
          // Stored-secret references in resources become the saved values again.
          const knownAgents = new Set(s.store.get().agents.map((agent) => agent.id))
          if (input.backupAgentId && !knownAgents.has(input.backupAgentId))
            throw new HttpError(400, 'Choose an existing backup agent.')
          if (
            input.backupAgentIds &&
            input.backupAgentIds.some((agentId) => !knownAgents.has(agentId))
          )
            throw new HttpError(400, 'Choose existing backup agents.')
          const dedupedBackups = input.backupAgentIds
            ? [...new Set(input.backupAgentIds)]
            : undefined
          change(s, input.id, input.expectedRevision, (bot) => ({
            backupAgentId:
              input.backupAgentId === null ? undefined : (input.backupAgentId ?? bot.backupAgentId),
            backupAgentIds:
              input.backupAgentIds === null
                ? undefined
                : dedupedBackups !== undefined
                  ? dedupedBackups.length
                    ? dedupedBackups
                    : undefined
                  : bot.backupAgentIds,
            role: input.role ?? bot.role,
            responsibilities: input.responsibilities ?? bot.responsibilities,
            state: bot.state,
            avatar: avatar === null ? undefined : (avatar ?? bot.avatar),
            autoRunOnMention:
              input.autoRunOnMention !== undefined
                ? input.autoRunOnMention || undefined
                : bot.autoRunOnMention,
            lookAround:
              input.lookAround === null
                ? undefined
                : input.lookAround !== undefined
                  ? input.lookAround
                  : bot.lookAround,
            resources: input.resources
              ? isEmpty(input.resources)
                ? undefined
                : input.resources
              : bot.resources,
          }))
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/lifecycle') {
        const input = decode(botLifecycleSchema, value)
        return yield* runtimeOperation(() => {
          change(s, input.id, input.expectedRevision, (bot) => ({
            role: bot.role,
            responsibilities: bot.responsibilities,
            state: input.action === 'pause' ? 'paused' : 'active',
            resources: bot.resources,
            avatar: bot.avatar,
          }))
          if (input.action === 'resume') s.tasks.releaseBotHold(input.id)
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/wakeup/upsert') {
        const input = decode(botWakeupUpsertSchema, value)
        return yield* runtimeOperation(() => {
          const { id, ...rest } = input
          s.botWakeups.upsert(id, rest, 'human')
          return result(s, id)
        })
      }
      if (path === '/api/bots/wakeup/toggle') {
        const input = decode(botWakeupToggleSchema, value)
        return yield* runtimeOperation(() => {
          s.botWakeups.toggle(input.id, input.wakeupId, input.enabled)
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/wakeup/snooze') {
        const input = decode(botWakeupSnoozeSchema, value)
        return yield* runtimeOperation(() => {
          s.botWakeups.snooze(input.id, input.wakeupId, input.snoozedUntil)
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/wakeup/delete') {
        const input = decode(botWakeupDeleteSchema, value)
        return yield* runtimeOperation(() => {
          s.botWakeups.remove(input.id, input.wakeupId)
          return result(s, input.id)
        })
      }
      if (path === '/api/bots/wakeup/trigger') {
        const input = decode(botWakeupTriggerSchema, value)
        yield* serviceResult(
          s.botWakeups.trigger(input.id, {
            wakeupId: input.wakeupId,
            prompt: input.prompt,
            requestId: input.requestId,
          }),
        )
        return yield* runtimeOperation(() => result(s, input.id))
      }
      if (path === '/api/bots/wakeup/suggestions') {
        const { id } = decode(
          mutableStruct({ id: maxValue(minValue(Schema.String, 1), 200) }),
          value,
        )
        return yield* runtimeOperation(() => s.botWakeups.suggestions(id))
      }
      if (path === '/api/bots/look-around/run') {
        const input = decode(
          mutableStruct({ id: maxValue(minValue(Schema.String, 1), 200) }),
          value,
        )
        return yield* serviceResult(runBotLookAround(s, input.id, { manual: true }))
      }
      if (path === '/api/bots/mention-handoff') {
        const input = decode(
          mutableStruct({
            botId: maxValue(minValue(Schema.String, 1), 200),
            prompt: maxValue(minValue(Schema.String, 1), 16000),
            sourceTaskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
            sourceRoomId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
            dispatchId: Schema.optional(maxValue(minValue(Schema.String, 1), 240)),
          }),
          value,
        )
        return yield* runtimeOperation(() => startActiveBotMentionHandoff(s, input))
      }
      if (path === '/api/bots/import/scan') {
        const input = decode(
          mutableStruct({ directoryPath: maxValue(minValue(Schema.String, 1), 1000) }),
          value,
        )
        return yield* runtimeOperation(() => ({ plan: scanLocalBotImport(input.directoryPath) }))
      }
      if (path === '/api/bots/import/commit') {
        const input = decode(
          mutableStruct({
            directoryPath: maxValue(minValue(Schema.String, 1), 1000),
            existingBotId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
            requestId: Schema.optional(uuidSchema),
            name: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
          }),
          value,
        )
        const plan = scanLocalBotImport(input.directoryPath)
        if (input.existingBotId) {
          return yield* runtimeOperation(() => {
            const botId = input.existingBotId!
            const task = s.store.task(botId)
            const currentBot = task.bot
            if (!currentBot || task.replica || task.archivedAt)
              throw new HttpError(404, 'Bot not found.')
            const baselineKey = `bot-import-baseline:${botId}`
            const rawBaseline = s.db
              .prepare('SELECT value FROM documents WHERE id = ?')
              .pluck()
              .get(baselineKey) as string | undefined
            const lastImported = rawBaseline
              ? (JSON.parse(rawBaseline) as { role: string; responsibilities: string })
              : undefined
            const merged = mergeBotImportUpdate(
              { role: currentBot.role, responsibilities: currentBot.responsibilities },
              lastImported,
              { role: plan.suggestedRole, responsibilities: plan.suggestedResponsibilities },
            )
            change(s, botId, currentBot.revision, (bot) => ({
              role: merged.role,
              responsibilities: merged.responsibilities,
              state: bot.state,
              resources: bot.resources,
              avatar: bot.avatar,
            }))
            // Imported routines always arrive paused (`enabled: false`).
            for (const item of plan.comesOver.filter((entry) => entry.kind === 'routine')) {
              const existingWakeups = s.botWakeups.list(botId)
              if (existingWakeups.some((w) => w.label === item.label)) continue
              try {
                s.botWakeups.upsert(
                  botId,
                  {
                    label: item.label.slice(0, 100),
                    prompt: item.detail,
                    kind: 'recurring',
                    schedule: '0 9 * * 1-5',
                    timezone: 'UTC',
                    enabled: false,
                  },
                  'human',
                )
              } catch {
                // Skip if wakeup limit reached.
              }
            }
            s.db
              .prepare(
                'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
              )
              .run(
                baselineKey,
                JSON.stringify({
                  role: plan.suggestedRole,
                  responsibilities: plan.suggestedResponsibilities,
                  sourceFingerprint: plan.sourceFingerprint,
                }),
              )
            s.activity.add('task', botId, 'Updated Bot from local import source', {
              preservedOwnerEdits: merged.preservedOwnerEdits,
              updatedFields: merged.updatedFields,
            })
            return { ...result(s, botId), plan, merged }
          })
        }
        const botId = randomUUID()
        const now = new Date().toISOString()
        const requestId = input.requestId ?? randomUUID()
        yield* startThreadEffect(s, {
          messageId: requestId,
          createTask: {
            id: botId,
            title: (input.name?.trim() || plan.suggestedName).slice(0, 200),
            repositoryId: SCRATCH_PROJECT_ID,
            agentId: '',
            status: 'draft',
            createdAt: now,
            messages: [],
            files: [],
            draft: '',
            example: false,
          },
          bot: {
            role: plan.suggestedRole,
            responsibilities: plan.suggestedResponsibilities,
          },
        })
        return yield* runtimeOperation(() => {
          for (const item of plan.comesOver.filter((entry) => entry.kind === 'routine')) {
            try {
              s.botWakeups.upsert(
                botId,
                {
                  label: item.label.slice(0, 100),
                  prompt: item.detail,
                  kind: 'recurring',
                  schedule: '0 9 * * 1-5',
                  timezone: 'UTC',
                  enabled: false,
                },
                'human',
              )
            } catch {
              // Skip if wakeup limit reached.
            }
          }
          s.db
            .prepare(
              'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
            )
            .run(
              `bot-import-baseline:${botId}`,
              JSON.stringify({
                role: plan.suggestedRole,
                responsibilities: plan.suggestedResponsibilities,
                sourceFingerprint: plan.sourceFingerprint,
              }),
            )
          s.activity.add('task', botId, `Imported Bot from ${plan.sourceKind} source`, {
            staysBehindCount: plan.staysBehind.length,
          })
          return { ...result(s, botId), plan }
        })
      }
      throw new HttpError(404, 'Unknown Bot action')
    }),
  )
}
