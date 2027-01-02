import type { CrewContext } from '../storage/directors.js'
import { computerUseBroker } from '../computer-use/computer-use-broker.js'
import { isDeepStrictEqual } from 'node:util'
import { sendingReply } from '../agents/tasks/message-source.js'
import { forkFromMessage } from '../agents/tasks/message-fork.js'
import { promoteSubthreadsToNormal } from '../agents/tasks/thread-grouping.js'
import { scheduleSelfSettle, settleThread, unsettleThread } from '../agents/tasks/settle-thread.js'
import { automationWorkspace, runtimeAutomationIssues } from '../jobs/validation.js'
import { restorableAutomation } from '@dovo/protocol'
import { nextQueuedMessage } from '@dovo/protocol'
import { workerResultPage } from '../agents/tasks/worker-result-page.js'
import { finishedAnswer, threadSnapshot } from './thread-snapshot.js'
import { threadProgress } from './worker-progress.js'
import { randomUUID, createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { Effect, Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  decode,
  mutableStruct,
  agentSchema,
  studioThreadsCommandSchema,
  studioAutomationsCommandSchema,
  studioUICommandSchema,
  studioDiagnosticsCommandSchema,
  enabledStudioTools,
  resolveTaskAgent,
  permissionPolicyWithinCeiling,
  resolveDelegatedPermission,
  permissionPolicySummary,
  type PermissionPolicy,
  studioReference,
  studioReferenceId,
  permissionPolicyIssue,
  supportsAccess,
  studioToolSettings,
  botProjectThread,
  type Task,
  type TaskSummary,
  type Automation,
  type MessageSource,
  type StudioToolPart,
  type StudioThreadCaller,
  resolveTaskDefaults,
  taskHarnessSchema,
  taskFamilyRunToken,
  SCRATCH_PROJECT_ID,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { RuntimeServices } from '../runtime-services.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { HttpError } from '../errors.js'
import { patchWorkspace } from '../http/endpoints/workspace-patch.js'
import { taskLifecycle } from '../http/endpoints/agents-routes.js'
import { runtimeDiagnostics } from '../http/diagnostics.js'
import {
  agentBrowserBatchSchema,
  agentBrowserCommandSchema,
  agentBrowserSaveSchema,
  agentBrowserUploadSchema,
  readBrowserActions,
} from '../previews/agent-browser.js'
import { browserBatchNeedsWrite, runBrowserBatch } from '../previews/agent-browser-batch.js'
import { formatStudioValidationError, normalizeStudioCommand } from './tool-definitions.js'
import {
  DESKTOP_BROWSER_PREFIX,
  desktopBrowserCommand,
  desktopBrowserConsoleDelta,
  desktopBrowserFocusedFrameOrigin,
  desktopBrowserList,
} from '../previews/desktop-browser.js'
import { studioSessions } from './ui-sessions.js'
import type { RoutineActor } from '../jobs/routine-provenance.js'
import { dryRunAutomation } from '../jobs/dry-run.js'
import {
  saveAgentBrowserDownload,
  uploadAgentBrowserFiles,
} from '../previews/agent-browser-files.js'
import { desktopReadiness } from '../computer-use/desktop-lock.js'
import { describeEffectiveAgentCapabilities } from '../auth/agent-operation-policies.js'
import { agentPrimitiveStore } from '../agent-tools/operation-store.js'

export type StudioPolicy = Pick<RunPolicy, 'permissions' | 'readOnly' | 'studioTools'> &
  Partial<Pick<RunPolicy, 'taskId' | 'runId' | 'codeDirectories'>> & {
    signal?: AbortSignal
    crew?: CrewContext
  }

/** A routine change from Studio Tools is always an agent change. Only a local run token that
 * names this thread can point at its owner message; forwarded and integration calls cannot. */
function routineActor(
  taskId: string,
  policy: StudioPolicy | undefined,
  claimed: { messageId: string; quote: string } | undefined,
): RoutineActor {
  const runId =
    policy && 'runId' in policy && 'taskId' in policy && policy.taskId === taskId
      ? policy.runId
      : undefined
  return {
    kind: 'agent',
    taskId,
    ...(typeof runId === 'string' ? { runId } : {}),
    ...(claimed ? { claimed } : {}),
  }
}

export function studioThreadCaller(s: Services, taskId: string): StudioThreadCaller | undefined {
  const task = s.store.get().tasks.find((task) => task.id === taskId)
  if (task)
    return {
      runtimeId: s.runtimeId,
      threadId: task.id,
      title: task.title.slice(0, 1000),
      bot: !!task.bot,
      ...sendingReply(task),
      coordinationDepth: task.coordinationDepth,
    }
}

export function forwardedThreadScope(runtimeId: string, threadId: string) {
  return `paired:${createHash('sha256')
    .update(JSON.stringify([runtimeId, threadId]))
    .digest('hex')}`
}

/** The sender of a prompt that an agent writes into another thread. Never the person. */
function agentMessageSource(s: Services, caller?: StudioThreadCaller): MessageSource {
  if (caller)
    return {
      kind: 'thread',
      runtimeId: caller.runtimeId === s.runtimeId ? 'local' : caller.runtimeId,
      runtimeIdentity: caller.runtimeId,
      threadId: caller.threadId,
      ...(caller.messageId ? { messageId: caller.messageId } : {}),
      ...(caller.bot ? { senderKind: 'bot' as const } : {}),
      title: (caller.title ?? 'Parent thread').slice(0, 400),
    }
  return { kind: 'system', label: 'Agent on paired computer' }
}

async function startStudioThread(s: Services, id: string, start: boolean | undefined) {
  if (start) {
    try {
      await s.tasks.start(id)
    } catch (error) {
      return {
        id,
        status: s.store.taskSummary(id).status,
        startError: error instanceof Error ? error.message : 'Could not start thread',
      }
    }
  }
  return {
    id,
    status: s.store.taskSummary(id).status,
    note: start
      ? 'Thread start accepted.'
      : 'Created a draft. Use resume to execute its prompt, or send to add a prompt and start.',
  }
}

const safeReference = (s: Services, kind: 'thread' | 'browser', id: string) => {
  try {
    return studioReference(s.runtimeId, kind, id)
  } catch {
    return undefined
  }
}

function threadAccess(s: Services, task: TaskSummary) {
  const agent = s.store.taskAgent(task)
  if (!agent) return undefined
  const { provider, permission, approvalPolicy, sandboxMode } = agent
  return { provider, permission, approvalPolicy, sandboxMode }
}

function threadBrief(s: Services, task: TaskSummary) {
  const {
    id,
    title,
    status,
    repositoryId,
    agentId,
    historyRevision,
    updatedAt,
    error,
    bot,
    archived,
    archivedAt,
    settledAt,
  } = task
  return {
    id,
    title,
    status,
    repositoryId,
    agentId,
    historyRevision,
    updatedAt,
    error: error?.slice(0, 1000),
    bot: bot ? true : undefined,
    ...(archived && !archivedAt ? { settled: true, settledAt } : {}),
    reference: safeReference(s, 'thread', id),
  }
}

function threadMessage(message: Task['messages'][number], offset = 0, limit = 8000) {
  const { id, role, text, createdAt } = message
  if (offset > text.length) throw new HttpError(400, 'Offset is outside the message')
  const end = offset + limit
  return {
    id,
    role,
    createdAt,
    text: text.slice(offset, end),
    nextOffset: end < text.length ? end : undefined,
  }
}

function threadHistory(s: Services, id: string, before?: string, limit?: number) {
  const page = s.store.historyPage(id, before, false)
  if (!page) throw new HttpError(409, 'This history cursor no longer exists. Read the latest page.')
  const messages: ReturnType<typeof threadMessage>[] = []
  let remaining = 6000
  for (let index = page.messages.length - 1; index >= 0; index--) {
    const message = page.messages[index]!
    if (remaining <= 0) break
    if (limit !== undefined && messages.length >= limit) break
    const preview = threadMessage(message, 0, Math.min(remaining, 4000))
    messages.push(preview)
    remaining -= preview.text.length
  }
  messages.reverse()
  return {
    messages,
    historyRevision: page.historyRevision,
    before: messages.length < page.messages.length ? messages[0]?.id : page.before,
  }
}

export function requireStudioPart(s: Services, part: string, policy?: StudioPolicy) {
  const enabled = enabledStudioTools(s.preferences.get())
  const setting = studioToolSettings.find((setting) => setting.part === part)
  const allowed =
    part === 'discover'
      ? studioToolSettings.some(
          ({ part }) => enabled[part] && (!policy || policy.studioTools?.[part]),
        )
      : setting && enabled[setting.part] && (!policy || policy.studioTools?.[setting.part])
  if (!allowed)
    throw new HttpError(403, `Studio Tools: ${part} is disabled for this run or runtime`)
}
export function studioReadAction(part: string, action: unknown, input?: Record<string, unknown>) {
  if (part === 'browsers' && String(action) === 'batch') {
    const steps = input?.steps
    if (!Array.isArray(steps) || !steps.length) return false
    return steps.every(
      (step) =>
        step &&
        typeof step === 'object' &&
        'action' in step &&
        readBrowserActions
          .filter((entry) => entry !== 'close')
          .includes(String((step as { action?: unknown }).action) as never),
    )
  }
  return (
    part === 'discover' ||
    (part === 'threads' &&
      [
        'list',
        'read',
        'message',
        'search',
        'wait',
        'snapshot',
        'snapshots',
        'watches',
        'answer-child-question',
        'queue_read',
        'triage_deck',
        'handoff_prepare',
      ].includes(String(action))) ||
    (part === 'automations' &&
      [
        'list',
        'read',
        'definition',
        'validate',
        'dryRun',
        'previewFromEvent',
        'eventStatus',
        'runs',
        'wait',
        'draft',
        'explain',
      ].includes(String(action))) ||
    (part === 'browsers' &&
      [
        ...readBrowserActions.filter((entry) => entry !== 'close'),
        'list',
        'logs',
        'focus_origin',
        'certificate',
        'capabilities',
      ].includes(String(action))) ||
    (part === 'ui' && ['list', 'snapshot', 'theme-read', 'skin-read'].includes(String(action))) ||
    part === 'diagnostics'
  )
}
async function approveThreadAccess(
  s: Services,
  taskId: string,
  policy: StudioPolicy,
  requested: PermissionPolicy,
  action: string,
  destination: { computer: string; thread: string; project?: string },
) {
  if (permissionPolicyWithinCeiling(policy.permissions, requested)) return policy
  const signal = policy.signal ?? AbortSignal.timeout(120000)
  const detail = JSON.stringify(
    {
      ...destination,
      current: permissionPolicySummary(policy.permissions),
      requested: permissionPolicySummary(requested),
      provider: requested.provider,
    },
    null,
    2,
  )
  let decision
  try {
    decision = await s.approvals.request(
      taskId,
      `studio_threads ${action}: increase access on ${destination.computer}?`,
      detail,
      signal,
    )
  } catch {
    throw new HttpError(403, 'Human approval unavailable for studio_threads permission increase')
  }
  if (signal.aborted || decision !== 'approve')
    throw new HttpError(403, 'Human approval required for studio_threads permission increase')
  const { provider, permission, approvalPolicy, sandboxMode } = requested
  return { ...policy, permissions: { provider, permission, approvalPolicy, sandboxMode } }
}

// Only forward a bounded policy. A paired runtime must never treat the flag as consent.
export async function approvePairedThreadCommand(
  s: Services,
  taskId: string,
  policy: StudioPolicy,
  command: Extract<typeof studioThreadsCommandSchema.Type, { allowPermissionIncrease?: boolean }>,
  computer: string,
  read: (part: 'threads' | 'discover', query: unknown) => Promise<unknown>,
) {
  const accessSchema = Schema.Struct({
    provider: agentSchema.fields.provider,
    permission: agentSchema.fields.permission,
    approvalPolicy: agentSchema.fields.approvalPolicy,
    sandboxMode: agentSchema.fields.sandboxMode,
  })
  if (command.action === 'create') {
    let base: typeof accessSchema.Type | undefined = command.harness
    if (!base) {
      const catalog = decode(
        Schema.Struct({
          agents: Schema.Array(Schema.Struct({ id: Schema.String, ...accessSchema.fields })),
          projects: Schema.Array(
            Schema.Struct({
              id: Schema.String,
              defaults: Schema.Struct({ harness: Schema.optional(accessSchema) }),
            }),
          ),
        }),
        await read('discover', {
          repositoryId: command.repositoryId,
          include: ['agents', 'projects'],
        }),
      )
      base = command.agentId
        ? catalog.agents.find((agent) => agent.id === command.agentId)
        : catalog.projects.find((project) => project.id === command.repositoryId)?.defaults.harness
    }
    if (!base)
      throw new HttpError(403, 'Choose an explicit harness to request access on this computer')
    const merged = { ...base, ...command.agentOverrides }
    const requested = {
      provider: base.provider,
      permission: merged.permission,
      approvalPolicy: merged.approvalPolicy ?? undefined,
      sandboxMode: merged.sandboxMode ?? undefined,
    }
    const permissions = (
      await approveThreadAccess(s, taskId, policy, requested, command.action, {
        computer,
        thread: command.title,
        project: command.repositoryId,
      })
    ).permissions
    return {
      permissions,
      command: {
        ...command,
        allowPermissionIncrease: false,
        agentOverrides: {
          ...command.agentOverrides,
          permission: requested.permission,
          approvalPolicy: requested.approvalPolicy ?? null,
          sandboxMode: requested.sandboxMode ?? null,
        },
      },
    }
  } else {
    const { thread } = decode(
      Schema.Struct({
        thread: Schema.Struct({
          id: Schema.String,
          title: Schema.String,
          repositoryId: Schema.String,
          access: Schema.optional(accessSchema),
        }),
      }),
      await read('threads', { action: 'wait', id: command.id, timeoutMs: 0 }),
    )
    if (!thread.access || thread.id !== command.id)
      throw new HttpError(403, 'Target thread access unavailable. Update the paired runtime.')
    const permissions = (
      await approveThreadAccess(s, taskId, policy, thread.access, command.action, {
        computer,
        thread: `${thread.title} (${thread.id})`,
        project: thread.repositoryId,
      })
    ).permissions
    return { permissions, command: { ...command, allowPermissionIncrease: false } }
  }
}
function withinPolicy(agent: ReturnType<typeof resolveTaskAgent>, policy?: StudioPolicy) {
  if (!policy) return
  if (!agent || !permissionPolicyWithinCeiling(policy.permissions, agent))
    throw new HttpError(403, 'Target thread or automation exceeds this agent’s permissions')
}
function validateFlow(s: Services, flow: Automation, policy?: StudioPolicy) {
  for (const node of flow.nodes) {
    if (node.data.kind !== 'task') continue
    if (node.data.botId) {
      // A Bot step runs with the Bot's settings, so the Bot must stay within this agent's access.
      const bot = s.store.get().tasks.find((task) => task.id === node.data.botId)
      if (bot) withinPolicy(s.store.taskAgent(bot), policy)
      continue
    }
    const defaults = s.store.taskDefaults(node.data.repositoryId)
    const task = {
      ...defaults,
      ...node.data,
      id: node.id,
      harness: node.data.harness ?? (node.data.agentId ? undefined : defaults.harness),
    }
    withinPolicy(resolveTaskAgent(task, s.store.agentsFor(task.repositoryId)), policy)
  }
  return runtimeAutomationIssues(flow, automationWorkspace(s.store))
}
async function waitFor<T>(
  read: () => T | Promise<T>,
  working: (value: T) => boolean,
  timeoutMs: number,
  authorize: () => void,
  signal?: AbortSignal,
  subscribe?: (wake: () => void) => () => void,
) {
  const until = Date.now() + timeoutMs
  let result = await read()
  while (working(result) && Date.now() < until) {
    const remaining = Math.max(0, until - Date.now())
    await new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        unsubscribe?.()
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const unsubscribe = subscribe?.(done)
      const timer = setTimeout(done, Math.min(subscribe ? 1000 : 250, remaining))
      timer.unref?.()
      signal?.addEventListener('abort', done, { once: true })
    })
    signal?.throwIfAborted()
    authorize()
    result = await read()
  }
  return result
}

function decodeStudioPart<S extends Schema.Codec<unknown, unknown, never, never>>(
  part: string,
  schema: S,
  value: unknown,
): S['Type'] {
  const normalized = normalizeStudioCommand(part, value)
  try {
    return decode(schema, normalized)
  } catch (cause) {
    throw new HttpError(400, formatStudioValidationError(part, normalized, cause))
  }
}
export async function studioTool(
  s: Services,
  taskId: string,
  part: string,
  value: unknown,
  authorize: () => void,
  policy?: StudioPolicy,
  forwardedCaller?: StudioThreadCaller,
  external?: { source: MessageSource; requiredSkills?: readonly string[] },
) {
  const check = () => {
    authorize()
    requireStudioPart(s, part, policy)
  }
  check()
  const decoded = decode(Schema.Record(Schema.String, Schema.Unknown), value)
  // Accept a pasted unified Studio reference wherever a bare ID is expected.
  const stripped =
    (part === 'threads' || part === 'browsers') && typeof decoded.id === 'string'
      ? studioReferenceId(decoded.id, part === 'threads' ? 'thread' : 'browser')
      : undefined
  const input =
    stripped !== undefined && stripped !== decoded.id ? { ...decoded, id: stripped } : decoded
  if (input !== decoded) value = input
  if (policy?.readOnly && !studioReadAction(part, input.action, input))
    throw new HttpError(403, 'This agent has read-only Studio Tools access')
  const workspace = s.store.get()
  if (part === 'discover') {
    const enabled = enabledStudioTools(s.preferences.get())
    const { repositoryId, agentId, include } = decode(
      mutableStruct({
        repositoryId: Schema.optional(Schema.String),
        agentId: Schema.optional(Schema.String),
        include: Schema.optional(
          Schema.Array(Schema.Literals(['computers', 'projects', 'agents', 'capabilities'])),
        ),
      }),
      value,
    )
    const scratch =
      (repositoryId === SCRATCH_PROJECT_ID || !include?.length || include.includes('projects')) &&
      !workspace.repositories.some((repo) => repo.id === SCRATCH_PROJECT_ID)
        ? await s.scratch.available()
        : undefined
    const projects = scratch ? [...workspace.repositories, scratch] : workspace.repositories
    if (repositoryId && !projects.some((repo) => repo.id === repositoryId))
      throw new HttpError(404, 'Project not found')
    const agents = s.store.agentsFor(repositoryId)
    if (agentId) {
      const agent = agents.find((agent) => agent.id === agentId)
      if (!agent) throw new HttpError(404, 'Configured agent not found')
      const adapter = await s.agents.get(agent.provider)
      const fetchedAt = new Date().toISOString()
      try {
        const catalog = adapter.models ? await adapter.models(agent) : { models: [] }
        check()
        const visible = catalog.models.filter((entry) => !entry.hidden && entry.id)
        return {
          agentId,
          catalog,
          total: visible.length,
          truncated: false,
          freshness: 'live' as const,
          fetchedAt,
        }
      } catch (error) {
        check()
        return {
          agentId,
          catalog: { models: [] },
          total: 0,
          truncated: false,
          freshness: 'error' as const,
          fetchedAt,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
    const explicitInclude = Boolean(include?.length)
    const wants = (section: 'computers' | 'projects' | 'agents' | 'capabilities') =>
      explicitInclude ? include!.includes(section) : section !== 'capabilities'
    const includeProjectDefaults =
      Boolean(repositoryId) || (explicitInclude && include!.includes('projects'))
    const toolAvailability = Object.fromEntries(
      studioToolSettings.map(({ part }) => {
        const reason = !enabled[part]
          ? 'disabled_on_runtime'
          : policy && !policy.studioTools?.[part]
            ? 'disabled_for_run'
            : undefined
        return [
          part,
          {
            available: !reason,
            ...(reason ? { reason } : {}),
            ...(part === 'ui' ? { localSessionRequired: true } : {}),
          },
        ]
      }),
    )
    return {
      toolAvailability,
      ...(wants('capabilities')
        ? {
            capabilities: {
              targetedSubagents: 1,
              compactToolResults: 1,
              desktopReadiness: 1,
              browserActions: 1,
              batchBrowserActions: 1,
              threadFilters: 1,
              activityFilters: 1,
              automationConcurrency: 1,
              automationStepPools: 1,
              automationPause: 1,
              automationReviewPrompt: 1,
              agentOperationCapabilities: 1,
              agentGitMutations: 1,
              agentForgeMutations: 1,
              agentReviewMutations: 1,
              agentOperations: 1,
              agentThreadControl: 1,
              agentWorkspaceBundles: 1,
              agentExperiments: 1,
              agentUiFlows: 1,
              agentEventConditions: 1,
              agentRoomParticipation: 1,
            },
            ...(policy && 'memoryScopes' in policy
              ? {
                  operationCapabilities: describeEffectiveAgentCapabilities(policy as RunPolicy),
                }
              : {}),
          }
        : !explicitInclude
          ? { capabilities: { targetedSubagents: 1 } }
          : {}),
      ...(wants('computers') || wants('capabilities')
        ? {
            hostLoad: {
              runtimeId: s.runtimeId,
              host: hostname(),
              resources: s.hostResources.sample(),
              activeThreads: workspace.tasks.filter((t) => t.status === 'running' && !t.archivedAt)
                .length,
              queuedThreads: workspace.tasks.filter(
                (t) => (t.queue?.length ?? 0) > 0 && !t.archivedAt,
              ).length,
            },
          }
        : {}),
      enabled: Object.fromEntries(
        Object.entries(enabled).map(([key, value]) => [
          key,
          value &&
            (!policy ||
              Object.entries(policy.studioTools ?? {}).some(
                ([part, enabled]) => part === key && enabled,
              )),
        ]),
      ),
      ...(wants('projects')
        ? {
            projects: projects.map(({ id, name }) => ({
              id,
              name,
              ...(includeProjectDefaults
                ? {
                    defaults: s.store.publicValue(
                      scratch?.id === id
                        ? resolveTaskDefaults(s.defaults.get(), scratch)
                        : s.store.taskDefaults(id),
                    ),
                  }
                : {}),
            })),
          }
        : {}),
      ...(wants('agents')
        ? {
            agents: agents.map(
              ({ id, name, provider, model, permission, approvalPolicy, sandboxMode }) => ({
                ...(explicitInclude ? { approvalPolicy, sandboxMode } : {}),
                id,
                name,
                provider,
                model,
                permission,
              }),
            ),
          }
        : {}),
      note: explicitInclude
        ? 'IDs are local to this runtime. UI sessions are live desktop/web sessions. Native mobile UI uses Device Hub.'
        : 'Compact summary returned. Pass include:["projects","agents","capabilities"] for full defaults and capability flags. Native mobile UI uses Device Hub.',
    }
  }
  if (part === 'threads') {
    const command = decodeStudioPart('threads', studioThreadsCommandSchema, value)
    if (
      forwardedCaller &&
      forwardedThreadScope(forwardedCaller.runtimeId, forwardedCaller.threadId) !== taskId
    )
      throw new HttpError(403, 'The forwarded caller does not match the thread scope')
    if (command.action === 'triage_deck') {
      const items = workspace.tasks
        .filter((task) => !task.archivedAt && !task.archived)
        .filter(
          (task) =>
            task.status === 'failed' ||
            task.status === 'review' ||
            (task.status === 'running' && task.queuePaused),
        )
        .slice(0, 25)
        .map((task) => threadBrief(s, task))
      return { count: items.length, items }
    }
    if (command.action === 'list') {
      const needle = command.query?.toLowerCase()
      const rows = workspace.tasks.filter((task) => {
        if (needle && !task.title.toLowerCase().includes(needle)) return false
        if (command.repositoryId && task.repositoryId !== command.repositoryId) return false
        if (command.status && task.status !== command.status) return false
        if (command.bot !== undefined && Boolean(task.bot) !== command.bot) return false
        if (
          command.archived !== undefined &&
          Boolean(task.archivedAt || task.archived) !== command.archived
        )
          return false
        if (
          command.settled !== undefined &&
          Boolean(task.archived && !task.archivedAt) !== command.settled
        )
          return false
        return true
      })
      const index = command.before ? rows.findIndex((task) => task.id === command.before) : -1
      if (command.before && index < 0) throw new HttpError(400, 'Unknown thread cursor')
      const limit = command.limit ?? 50
      const items = rows
        .slice(index + 1, index + 1 + limit)
        .map(
          ({
            id,
            title,
            status,
            repositoryId,
            agentId,
            archived,
            archivedAt,
            settledAt,
            updatedAt,
            activeRunId,
            history,
            error,
            bot,
          }) => ({
            id,
            reference: safeReference(s, 'thread', id),
            title,
            status,
            running: Boolean(activeRunId),
            repositoryId,
            agentId,
            updatedAt,
            messageCount: history.messages,
            archivedAt,
            ...(archived && !archivedAt ? { settled: true, settledAt } : {}),
            error: error?.slice(0, 500),
            bot: bot ? true : undefined,
          }),
        )
      return {
        threads: items,
        total: rows.length,
        before: rows.length > index + 1 + limit ? items.at(-1)?.id : undefined,
      }
    }
    if (command.action === 'watches' || command.action === 'watch' || command.action === 'unwatch')
      throw new HttpError(400, 'Manage thread watches on the originating runtime')
    if (policy?.crew && (command.action === 'snapshot' || command.action === 'send')) {
      const child = s.store.taskSummary(command.id)
      const parent = child.spawnParent
      if (
        parent &&
        parent.runtimeId !== s.runtimeId &&
        forwardedThreadScope(parent.runtimeId, parent.threadId) === taskId
      ) {
        s.directors.refreshCrew(child.id, policy.crew)
        if (!policy.crew.active) {
          for (const q of s.questions.list())
            if (q.taskId === child.id && q.directorAnswering)
              s.questions.answerByParent(child.id, q.id)
        }
      }
    }
    if (command.action === 'answer-child-question') {
      const child = s.store.taskSummary(command.id)
      const parent = child.spawnParent
      const coordinator =
        parent &&
        (parent.runtimeId === s.runtimeId
          ? parent.threadId
          : forwardedThreadScope(parent.runtimeId, parent.threadId))
      if (!coordinator || coordinator !== taskId)
        throw new HttpError(403, 'This question belongs to another parent thread')
      if (
        s.questions.answerByParent(child.id, command.questionId, command.answers) ===
        'already-answered'
      )
        return { ok: true, alreadyAnswered: true }
      return { ok: true }
    }
    if (command.action === 'snapshot') {
      const snapshot = threadSnapshot(s, command.id)
      const reply =
        command.resultPage && snapshot.phase === 'completed'
          ? finishedAnswer(s, s.store.taskSummary(command.id))
          : undefined
      return {
        ...snapshot,
        ...(command.resultPage ? { resultPage: workerResultPage(reply, command.resultPage) } : {}),
        ...(command.progress ? { progress: threadProgress(s, command.id) } : {}),
      }
    }
    if (command.action === 'snapshots') {
      return {
        snapshots: command.ids.map((rawId) => {
          const resolvedId = studioReferenceId(rawId, 'thread') ?? rawId
          try {
            return { id: resolvedId, ok: true as const, snapshot: threadSnapshot(s, resolvedId) }
          } catch (error) {
            return {
              id: resolvedId,
              ok: false as const,
              error: error instanceof Error ? error.message : 'Thread not found',
            }
          }
        }),
      }
    }
    if (command.action === 'search') return s.store.searchHistory(command.query, command.id)
    if (command.action === 'create') {
      if (
        command.repositoryId &&
        command.repositoryId !== SCRATCH_PROJECT_ID &&
        !s.store.get().repositories.some((repo) => repo.id === command.repositoryId)
      )
        throw new HttpError(404, 'Project not found')
      const defaults = s.store.taskDefaults(command.repositoryId)
      const selected = {
        ...defaults,
        id: 'new',
        agentId: command.agentId ?? '',
        harness: command.harness ?? (command.agentId ? undefined : defaults.harness),
        agentOverrides: command.agentOverrides,
      }
      const agent = resolveTaskAgent(selected, s.store.agentsFor(command.repositoryId))
      if (!agent) throw new HttpError(400, 'Choose an available agent or harness')
      const resolved =
        policy && !command.allowPermissionIncrease
          ? resolveDelegatedPermission(
              policy.permissions,
              agent.provider,
              {
                permission: command.agentOverrides?.permission ?? command.harness?.permission,
                approvalPolicy:
                  command.agentOverrides?.approvalPolicy ?? command.harness?.approvalPolicy,
                sandboxMode: command.agentOverrides?.sandboxMode ?? command.harness?.sandboxMode,
              },
              command.agentId ? agent.permission : undefined,
            )
          : undefined
      if (resolved && !resolved.policy) throw new HttpError(resolved.status, resolved.error)
      const inherited = resolved?.policy ?? agent
      const issue = permissionPolicyIssue(inherited)
      if (issue) throw new HttpError(400, issue)
      if (!supportsAccess(inherited.provider, inherited.permission))
        throw new HttpError(
          400,
          'The destination provider cannot preserve these permissions. Choose a compatible provider or explicitly request a supported mode.',
        )
      const overrides = {
        ...command.agentOverrides,
        permission: inherited.permission,
        approvalPolicy: inherited.approvalPolicy ?? null,
        sandboxMode: inherited.sandboxMode ?? null,
      }
      if (command.start && !command.prompt?.trim())
        throw new HttpError(400, 'Add a prompt to create and start a thread')
      const create = async () => {
        if (policy && command.allowPermissionIncrease) {
          await approveThreadAccess(s, taskId, policy, inherited, command.action, {
            computer: hostname(),
            thread: command.title,
            project: command.repositoryId,
          })
        }
        if (command.repositoryId === SCRATCH_PROJECT_ID) await s.scratch.ensure()
        check()
        const localCaller = forwardedCaller ? undefined : studioThreadCaller(s, taskId)
        const caller = forwardedCaller ?? localCaller
        const spawnParent =
          command.spawnParent ??
          (caller && !botProjectThread(caller.bot, command.repositoryId)
            ? { runtimeId: caller.runtimeId, threadId: caller.threadId, title: caller.title }
            : undefined)
        if (external?.requiredSkills?.length) {
          const resources = s.store.taskResources(
            { ...selected, repositoryId: command.repositoryId },
            agent,
          )
          const enabled = new Set(
            resources.skills.filter((skill) => skill.enabled).map((skill) => skill.name),
          )
          const missing = [...new Set(external.requiredSkills)].filter((name) => !enabled.has(name))
          if (missing.length)
            throw new HttpError(
              400,
              `Required skills are unavailable for ${agent.name || agent.provider} on ${hostname()}: ${missing.join(', ')}`,
            )
        }
        const task = s.tasks.create({
          title: command.title,
          repositoryId: command.repositoryId,
          harness: command.harness,
          execution: command.execution,
          worktreeIncludeChanges: command.worktreeIncludeChanges,
          agentOverrides: overrides,
          agentId: command.agentId ?? '',
          objective: command.prompt ?? '',
          messageSource: external?.source ?? agentMessageSource(s, caller),
          spawnParent,
          coordinationDepth: command.coordinationDepth,
        })
        if (
          policy?.crew &&
          caller &&
          command.spawnParent?.threadId === caller.threadId &&
          command.spawnParent.runtimeId === caller.runtimeId
        )
          s.directors.bindCrew(task, policy.crew)
        return startStudioThread(s, task.id, command.start)
      }
      if (command.requestId)
        return s.mutations.execute(
          `studio:${taskId}`,
          command.requestId,
          {
            command: {
              ...command,
              spawnParent: command.spawnParent
                ? { ...command.spawnParent, title: undefined }
                : undefined,
            },
            policy: policy && {
              permissions: policy.permissions,
              readOnly: policy.readOnly,
              studioTools: policy.studioTools,
            },
            requiredSkills: external?.requiredSkills,
          },
          create,
        )
      return create()
    }
    const target = s.store.taskSummary(command.id)
    if (command.action === 'read') {
      if (command.detail === 'full')
        return {
          thread: s.store.publicValue(target),
          history: s.store.historyPage(command.id, command.before),
        }
      const thread = threadBrief(s, target)
      if (command.detail === 'files') return { thread, files: s.store.publicValue(target.files) }
      if (command.detail === 'checkpoints')
        return { thread, history: s.store.historyPage(command.id, command.before) }
      return {
        thread,
        history: threadHistory(s, command.id, command.before, command.limit),
      }
    }
    if (command.action === 'message') {
      const message = s.store.taskMessage(target.id, command.messageId)
      if (!message) throw new HttpError(404, 'Message not found in this thread')
      return threadMessage(message, command.offset)
    }
    if (command.action === 'wait') {
      const working = (task: TaskSummary) =>
        s.tasks.hasWorkingFamily(task.id) || (!!nextQueuedMessage(task) && !task.queuePaused)
      const thread = await waitFor(
        () => s.store.taskSummary(command.id),
        working,
        command.timeoutMs ?? 20000,
        check,
        undefined,
        (wake) => {
          const offStore = s.store.onCommitted(wake)
          const offWatch = s.threadWatch.onChanged(() => wake())
          return () => {
            offStore()
            offWatch()
          }
        },
      )
      const running = working(thread)
      return {
        thread: { ...threadBrief(s, thread), access: threadAccess(s, thread) },
        running,
        ...(running ? {} : { history: threadHistory(s, thread.id) }),
      }
    }
    if (command.action === 'queue_read') {
      const fullTarget = s.store.task(command.id)
      const queue = fullTarget.queue ?? []
      const scheduled = s.threadBarriers?.scheduledQueueReleases?.(fullTarget.id)
      return {
        id: fullTarget.id,
        paused: Boolean(fullTarget.queuePaused),
        version: queue.length,
        queuedMessages: queue.map((m) => ({
          id: m.id,
          text: m.text.slice(0, 2000),
          createdAt: m.createdAt,
          ...(m.paused ? { paused: true } : {}),
          ...(scheduled?.get(m.id) ? { scheduledAt: scheduled.get(m.id) } : {}),
        })),
      }
    }
    if (command.action === 'handoff_prepare') {
      const fullTarget = s.store.task(command.id)
      const store = agentPrimitiveStore(s)
      const proposal = store.createProposal({
        taskId,
        kind: 'thread_handoff',
        title: `Handoff "${fullTarget.title}" to runtime ${command.targetRuntimeId}`,
        runtimeId: s.runtimeId,
        payload: {
          sourceRuntimeId: s.runtimeId,
          sourceTaskId: fullTarget.id,
          targetRuntimeId: command.targetRuntimeId,
          targetRepositoryId: command.targetRepositoryId ?? fullTarget.repositoryId,
          title: fullTarget.title,
          summary: command.summary ?? fullTarget.statusCheckpoint?.summary ?? '',
          changedFiles: fullTarget.files.map((f) => f.path).slice(0, 50),
          messageCount: fullTarget.messages.length,
        },
      })
      return {
        proposalId: proposal.id,
        operationId: proposal.operationId,
        status: 'pending_approval' as const,
        proposal: proposal.payload,
        note: 'Handoff card staged. Credentials, pairings, and secrets are never transferred.',
      }
    }
    if (
      !forwardedCaller &&
      command.id === taskId &&
      (command.action === 'settle' || command.action === 'unsettle')
    ) {
      return scheduleSelfSettle(s, taskId, policy?.runId, command.action === 'settle')
    }
    if (command.id === taskId && !(command.action === 'send' && target.bot))
      throw new HttpError(
        409,
        'Use this conversation’s normal reply and lifecycle controls for its own run',
      )
    let ceiling = policy
    if (policy && 'allowPermissionIncrease' in command && command.allowPermissionIncrease) {
      const requested = threadAccess(s, target)
      if (!requested) throw new HttpError(403, 'Target thread access unavailable')
      ceiling = await approveThreadAccess(s, taskId, policy, requested, command.action, {
        computer: hostname(),
        thread: `${target.title} (${target.id})`,
        project: target.repositoryId,
      })
      check()
    }
    withinPolicy(s.store.taskAgent(s.store.taskSummary(target.id)), ceiling)
    if (command.action === 'send') {
      if (!command.text.trim()) throw new HttpError(400, 'Add a message')
      const caller = forwardedCaller ?? studioThreadCaller(s, taskId)
      if (target.bot) {
        if (!caller)
          throw new HttpError(409, 'Update the calling runtime before sending work to a Bot')
        return s.mutations.execute(
          `studio-bot-call:${taskId}:${target.id}`,
          command.messageId,
          { text: command.text },
          async () => {
            check()
            const depth = (caller.coordinationDepth ?? 0) + 1
            if (depth > 3) throw new HttpError(409, 'Maximum child agent nesting reached')
            await s.scratch.ensure()
            check()
            const current = s.store.taskSummary(target.id)
            const bot = current.bot
            if (!bot || current.replica || current.archivedAt)
              throw new HttpError(404, 'This Bot is unavailable on this computer')
            if (bot.state === 'paused') throw new HttpError(409, 'Resume the Bot before calling it')
            const agent = s.store.taskAgent(current)
            withinPolicy(agent, ceiling)
            if (!agent) throw new HttpError(400, 'Select an agent for this Bot first')
            const task = s.tasks.create({
              title: `${current.title} · ${command.text.trim().split('\n', 1)[0]}`.slice(0, 200),
              repositoryId: SCRATCH_PROJECT_ID,
              execution: 'main',
              agentId: '',
              harness: decode(taskHarnessSchema, {
                ...agent,
                resources: undefined,
                instructions: [
                  agent.instructions,
                  `Bot role: ${bot.role}\nStanding responsibilities: ${bot.responsibilities}`,
                ]
                  .filter(Boolean)
                  .join('\n\n'),
              }),
              objective: command.text,
              linkedCheckouts: current.pendingLinkedCheckouts ?? current.linkedCheckouts ?? [],
              messageSource: external?.source ?? agentMessageSource(s, caller),
              coordinationDepth: depth,
              botMention: {
                runtimeId: s.runtimeId,
                botId: target.id,
                sourceRuntimeId: caller.runtimeId,
                sourceTaskId: caller.threadId,
                sourceMessageId: command.messageId,
                sourceTitle: caller.title,
              },
            })
            return {
              ...(await startStudioThread(s, task.id, true)),
              reference: safeReference(s, 'thread', task.id),
            }
          },
        )
      }
      if (!external)
        return runClientEffect(
          s.tasks.sendFromAgentEffect(
            command.id,
            command.messageId,
            command.text,
            agentMessageSource(s, caller),
          ),
        )
      return runClientEffect(
        s.tasks.sendEffect(
          command.id,
          command.messageId,
          command.text,
          [],
          undefined,
          true,
          undefined,
          external.source,
        ),
      )
    }
    if (command.action === 'stop') {
      if (target.activeRunId) s.tasks.cancel(command.id)
      else await s.tasks.stopAgents(command.id, taskFamilyRunToken(s.store.get().tasks, command.id))
      return { ok: true }
    }
    if (command.action === 'resume') {
      await s.tasks.start(command.id)
      return { ok: true }
    }
    if (command.action === 'detach') {
      return promoteSubthreadsToNormal(s, { taskIds: [command.id] })
    }
    if (
      command.action === 'queue_add' ||
      command.action === 'queue_edit' ||
      command.action === 'queue_remove' ||
      command.action === 'queue_pause' ||
      command.action === 'queue_resume' ||
      command.action === 'schedule' ||
      command.action === 'start_after' ||
      command.action === 'steer'
    ) {
      const fullTarget = s.store.task(command.id)
      const currentQueue = fullTarget.queue ?? []
      if (command.action === 'queue_pause' || command.action === 'queue_resume') {
        const paused = command.action === 'queue_pause'
        s.store.updateTask(command.id, (task) => ({ ...task, queuePaused: paused }))
        return { ok: true as const, id: command.id, paused }
      }
      if (command.action === 'start_after') {
        if (command.afterTaskId === command.id) {
          throw new HttpError(400, 'A thread cannot wait on itself.')
        }
        // Validate the dependency thread exists before creating a durable barrier.
        s.store.taskSummary(command.afterTaskId)
        const promptText =
          command.text?.trim() || 'Continue now that the dependency thread settled.'
        const barrier = s.threadBarriers.create({
          mode: 'all',
          targets: [
            {
              taskId: command.afterTaskId,
              desiredStates: ['done', 'review'],
            },
          ],
          action: {
            kind: 'send',
            taskId: command.id,
            prompt: promptText,
          },
          createdByTaskId: taskId,
        })
        return {
          ok: true as const,
          id: command.id,
          barrierId: barrier.id,
          afterTaskId: command.afterTaskId,
          status: barrier.status,
          note: `Registered wait barrier ${barrier.id}; thread will receive the follow-up once ${command.afterTaskId} settles.`,
        }
      }
      if (command.action === 'queue_add' || command.action === 'schedule') {
        const textValue = (command.text ?? '').trim()
        if (!textValue) throw new HttpError(400, 'Provide text to queue.')
        const messageId = ('messageId' in command && command.messageId) || randomUUID()
        if (command.action === 'schedule') {
          let parsedAt: number | undefined
          if (command.runAt) {
            parsedAt = Date.parse(command.runAt)
            if (!Number.isFinite(parsedAt)) {
              throw new HttpError(400, `Invalid ISO timestamp for runAt: "${command.runAt}".`)
            }
          }
          const dueNow = parsedAt !== undefined && parsedAt <= Date.now()
          const nextEntry = {
            id: messageId,
            role: 'user' as const,
            text: textValue,
            createdAt: new Date().toISOString(),
            paused: !dueNow,
          }
          s.store.updateTask(command.id, (task) => ({
            ...task,
            queue: [...(task.queue ?? []), nextEntry],
          }))
          if (dueNow) {
            if (fullTarget.status !== 'running' && !fullTarget.queuePaused) {
              void s.tasks.start(command.id).catch(() => undefined)
            }
          } else if (parsedAt !== undefined) {
            s.threadBarriers.scheduleQueueRelease(command.id, messageId, parsedAt)
          }
          return {
            ok: true as const,
            id: command.id,
            messageId,
            scheduled: true as const,
            durable: parsedAt !== undefined && !dueNow,
            ...(command.runAt ? { runAt: command.runAt } : {}),
            ...(command.afterQuotaReset ? { afterQuotaReset: true } : {}),
            paused: !dueNow,
            queueLength: currentQueue.length + 1,
            note: dueNow
              ? `Scheduled time ${command.runAt} already elapsed; queued immediately.`
              : command.runAt
                ? `Durably scheduled in queue until ${command.runAt}.`
                : 'Held in queue (paused) until resumed after quota reset.',
          }
        }
        const nextEntry = {
          id: messageId,
          role: 'user' as const,
          text: textValue,
          createdAt: new Date().toISOString(),
        }
        s.store.updateTask(command.id, (task) => ({
          ...task,
          queue: [...(task.queue ?? []), nextEntry],
        }))
        return {
          ok: true as const,
          id: command.id,
          messageId,
          queueLength: currentQueue.length + 1,
          paused: Boolean(fullTarget.queuePaused),
        }
      }
      if (command.action === 'queue_edit' || command.action === 'queue_remove') {
        if (
          command.expectedVersion !== undefined &&
          command.expectedVersion !== currentQueue.length
        ) {
          throw new HttpError(
            409,
            `[STALE_REVISION] Queue version is ${currentQueue.length}, expected ${command.expectedVersion}. Read queue again.`,
          )
        }
        const exists = currentQueue.some((m) => m.id === command.messageId)
        if (!exists) throw new HttpError(404, `Queued message "${command.messageId}" not found.`)
        const updatedQueue =
          command.action === 'queue_remove'
            ? currentQueue.filter((m) => m.id !== command.messageId)
            : currentQueue.map((m) =>
                m.id === command.messageId ? { ...m, text: command.text } : m,
              )
        s.store.updateTask(command.id, (task) => ({ ...task, queue: updatedQueue }))
        if (command.action === 'queue_remove') {
          s.threadBarriers?.cancelScheduledQueueRelease?.(command.id, command.messageId)
        }
        return { ok: true as const, id: command.id, queueLength: updatedQueue.length }
      }
      if (command.action === 'steer') {
        const caller = forwardedCaller ?? studioThreadCaller(s, taskId)
        const messageId = command.messageId ?? randomUUID()
        const sent = await runClientEffect(
          s.tasks.sendFromAgentEffect(
            command.id,
            messageId,
            command.text,
            agentMessageSource(s, caller),
          ),
        )
        return {
          ok: true as const,
          steered: true,
          id: command.id,
          messageId,
          note: 'Steering message delivered. Once consumed by a running turn it cannot be recalled.',
          result: sent,
        }
      }
    }
    if (command.action === 'fork' || command.action === 'side_thread_create') {
      const fullTarget = s.store.task(command.id)
      const caller = forwardedCaller ?? studioThreadCaller(s, taskId)
      const isSide = command.action === 'side_thread_create'
      if (!isSide && command.messageId) {
        const forkId = randomUUID()
        const { id: createdId } = forkFromMessage(s, {
          id: fullTarget.id,
          messageId: command.messageId,
          forkId,
        })
        if (command.title) {
          s.store.updateTask(createdId, (t) => ({
            ...t,
            title: command.title!.slice(0, 200),
          }))
        }
        if (command.prompt?.trim()) {
          if (command.start) {
            await runClientEffect(
              s.tasks.sendFromAgentEffect(
                createdId,
                randomUUID(),
                command.prompt.trim(),
                agentMessageSource(s, caller),
              ),
            )
            return {
              id: createdId,
              status: s.store.taskSummary(createdId).status,
              note: 'Forked from message and started follow-up prompt.',
              sourceTaskId: fullTarget.id,
              messageId: command.messageId,
              kind: 'fork' as const,
              reference: safeReference(s, 'thread', createdId),
            }
          }
          s.store.updateTask(createdId, (t) => ({ ...t, draft: command.prompt!.trim() }))
        }
        const started = await startStudioThread(s, createdId, Boolean(command.start))
        return {
          ...started,
          sourceTaskId: fullTarget.id,
          messageId: command.messageId,
          kind: 'fork' as const,
          reference: safeReference(s, 'thread', createdId),
        }
      }
      const forked = s.tasks.create({
        title: command.title ?? `${isSide ? 'Side' : 'Fork'}: ${fullTarget.title}`.slice(0, 200),
        repositoryId: fullTarget.repositoryId,
        agentId: fullTarget.agentId,
        harness: fullTarget.harness,
        agentOverrides: fullTarget.agentOverrides,
        execution: fullTarget.execution,
        ...(fullTarget.linkedCheckouts?.length
          ? { linkedCheckouts: fullTarget.linkedCheckouts }
          : {}),
        objective: command.prompt ?? '',
        messageSource: external?.source ?? agentMessageSource(s, caller),
        spawnParent: {
          runtimeId: s.runtimeId,
          threadId: fullTarget.id,
          title: fullTarget.title.slice(0, 400),
        },
      })
      if (!isSide && fullTarget.messages.length > 0) {
        const history = fullTarget.messages.filter(
          (message) => message.role === 'assistant' || !message.file,
        )
        const copied = s.attachments.copyHistory(forked.id, history)
        s.store.updateTaskHistory(forked.id, (current) => ({
          ...current,
          forkedFrom: { taskId: fullTarget.id, title: fullTarget.title },
          messages: [...copied, ...current.messages],
        }))
      }
      const started = await startStudioThread(s, forked.id, isSide ? true : Boolean(command.start))
      return {
        ...started,
        sourceTaskId: fullTarget.id,
        kind: isSide ? 'side_thread' : 'fork',
        reference: safeReference(s, 'thread', forked.id),
      }
    }
    if (command.action === 'side_thread_bring_back') {
      const side = s.store.task(command.id)
      const lastAssistant = [...side.messages].reverse().find((m) => m.role === 'assistant')
      const summary = lastAssistant?.text.slice(0, 2000) ?? side.statusCheckpoint?.summary ?? ''
      const parentId = side.spawnParent?.threadId ?? side.delegation?.parentTaskId
      return {
        ok: true as const,
        sideThreadId: side.id,
        parentTaskId: parentId ?? null,
        summary,
        changedFiles: side.files.map((f) => f.path),
      }
    }
    if (command.action === 'side_thread_discard') {
      return runClientEffect(
        taskLifecycle(s, command.id, 'archive').pipe(Effect.provideService(RuntimeServices, s)),
      )
    }
    if (command.action === 'switch_harness' || command.action === 'revert_harness') {
      if (command.action === 'revert_harness') {
        const switchId =
          command.switchId ??
          s.leapfrog.listHarnessSwitches(command.id).find((rec) => !rec.reverted)?.id
        if (!switchId) {
          throw new HttpError(404, 'No active harness switch found to revert for this thread.')
        }
        return s.leapfrog.runMcpTool(
          s,
          command.id,
          { action: 'revert_harness', switchId },
          Boolean(policy?.readOnly),
        )
      }
      if (policy?.readOnly) throw new HttpError(403, 'Switching harness requires write access.')
      return s.leapfrog.switchThreadHarness(
        s,
        { taskId: command.id, targetAgentId: command.agentId },
        command.harness,
        policy?.permissions,
      )
    }
    if (command.action === 'settle') return settleThread(s, command.id)
    if (command.action === 'unsettle') return unsettleThread(s, command.id)
    if (target.bot)
      throw new HttpError(403, 'Only a person can archive or restore a Bot from Dovo.')
    return runClientEffect(
      taskLifecycle(s, command.id, command.action === 'archive' ? 'archive' : 'restore').pipe(
        Effect.provideService(RuntimeServices, s),
      ),
    )
  }
  if (part === 'automations') {
    const command = decodeStudioPart('automations', studioAutomationsCommandSchema, value)
    if (command.action === 'list')
      return {
        automations: workspace.automations.map(({ id, name, enabled }) => ({
          id,
          name,
          enabled: enabled ?? false,
        })),
      }
    if (command.action === 'draft') {
      const prompt = command.prompt.trim()
      const suggestedId = `draft-${randomUUID().slice(0, 8)}`
      return {
        draft: true,
        id: suggestedId,
        name: prompt.split('\n')[0]?.slice(0, 64) || 'Draft automation',
        trigger: /every|daily|hourly|cron|schedule/i.test(prompt) ? 'schedule' : 'manual',
        steps: [{ id: 'step-1', kind: 'task', label: 'Run drafted objective', prompt }],
        note: 'Draft only. Validate with dryRun or propose to human via automation_prepare.',
      }
    }
    if (command.action === 'explain') {
      const flow = workspace.automations.find((item) => item.id === command.id)
      if (!flow) throw new HttpError(404, 'Automation not found')
      const triggers = flow.nodes
        .filter((n) => n.data.kind === 'trigger')
        .map((n) => n.data.trigger)
      const tasks = flow.nodes
        .filter((n) => n.data.kind === 'task')
        .map((n) => ({
          id: n.id,
          label: n.data.label,
          botId: n.data.botId ?? null,
          repositoryId: n.data.repositoryId ?? null,
        }))
      const reviews = flow.nodes.filter((n) => n.data.kind === 'review').map((n) => n.data.label)
      return {
        id: flow.id,
        name: flow.name,
        enabled: Boolean(flow.enabled),
        triggers,
        steps: tasks,
        reviewGates: reviews,
        edgeCount: flow.edges.length,
      }
    }
    if (command.action === 'readRun') return { run: s.jobs.summary(command.id) }
    if (command.action === 'runsBySubject') return { runs: s.jobs.list(undefined, command.subject) }
    if (command.action === 'definition' || command.action === 'restore') {
      const run = s.jobs.detail(command.id)
      const current = workspace.automations.find((item) => item.id === run.automationId)
      if (!current) throw new HttpError(404, 'Automation no longer exists')
      if (command.action !== 'restore')
        return { automation: restorableAutomation(run.flow, current), expected: current }
      if (!isDeepStrictEqual(current, command.expected))
        throw new HttpError(409, 'Automation changed. Keep your draft and compare again.')
      if (command.definition.id !== current.id)
        throw new HttpError(400, 'Restore must keep the automation ID')
      const flow = restorableAutomation(command.definition, current)
      const issues = validateFlow(s, flow, policy)
      if (issues.length) throw new HttpError(400, issues.join('\n'))
      const changes = Object.fromEntries(
        [...new Set([...Object.keys(current), ...Object.keys(flow)])]
          .filter((key) => key !== 'id')
          .map((key) => [
            key,
            { before: Reflect.get(current, key), after: Reflect.get(flow, key) ?? null },
          ]),
      )
      return patchWorkspace(
        s,
        { collection: 'automations', id: flow.id, changes },
        `studio:${taskId}`,
        undefined,
        routineActor(taskId, policy, command.source),
      )
    }
    if (command.action === 'dryRun') {
      // Evaluation only, like `POST /api/jobs/dry-run`: it saves, starts and sends nothing.
      let webhookBlocked: string | undefined
      try {
        s.policy.require('webhookTasks')
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        webhookBlocked = error.message
      }
      return dryRunAutomation(
        { flow: command.automation, input: command.input, stopAt: command.stopAt },
        { workspace: automationWorkspace(s.store), webhookBlocked },
      )
    }
    if ('automation' in command) {
      const flow = command.automation
      const issues =
        command.action === 'validate'
          ? runtimeAutomationIssues(flow, automationWorkspace(s.store))
          : validateFlow(s, flow, policy)
      if (command.action === 'validate') return { issues, valid: !issues.length }
      if (issues.length) throw new HttpError(400, issues.join('\n'))
      const existing = workspace.automations.find((item) => item.id === flow.id)
      if (command.action === 'create' && existing)
        throw new HttpError(409, 'Automation ID already exists')
      if (command.action === 'update' && !existing) throw new HttpError(404, 'Automation not found')
      const changes = Object.fromEntries(
        Object.entries(flow)
          .filter(([key]) => key !== 'id')
          .map(([key, after]) => [
            key,
            {
              before: existing && Object.entries(existing).find(([name]) => name === key)?.[1],
              after,
            },
          ]),
      )
      const result = await patchWorkspace(
        s,
        {
          collection: 'automations',
          id: flow.id,
          create: existing ? undefined : flow,
          changes: existing ? changes : {},
        },
        `studio:${taskId}`,
        undefined,
        routineActor(taskId, policy, command.source),
      )
      if (result.outcome === 'rejected')
        throw new HttpError(409, result.reason ?? 'Automation changed; read it again')
      return { id: flow.id, ...result }
    }
    if (command.action === 'wait') {
      const read = () => s.jobs.detail(command.id)
      return {
        run: await waitFor(
          read,
          (run) =>
            run.pause?.phase !== 'paused' &&
            (run.status === 'running' || !!run.queuedForAdmission || !!run.waitingForStepPool),
          command.timeoutMs ?? 20000,
          check,
        ),
      }
    }
    if (
      command.action === 'cancel' ||
      command.action === 'retry' ||
      command.action === 'pause' ||
      command.action === 'resume'
    ) {
      const run = s.jobs.detail(command.id)
      if (run.taskIds.includes(taskId))
        throw new HttpError(409, 'Cannot control the automation running this agent')
      validateFlow(s, run.flow, policy)
      if (command.action === 'cancel') {
        await s.jobs.cancel(command.id)
        return { ok: true }
      }
      if (command.action === 'pause' || command.action === 'resume') {
        s.jobs[command.action](command.id)
        return { ok: true }
      }
      return { id: s.jobs.retry(command.id) }
    }
    const flow = workspace.automations.find((item) => item.id === command.id)
    if (!flow) throw new HttpError(404, 'Automation not found')
    if (command.action === 'read') return { automation: flow }
    if (command.action === 'runs') return { runs: s.jobs.list(flow.id, command.subject) }
    if (command.action === 'eventStatus') {
      if (!flow.nodes.some(({ data }) => data.kind === 'trigger' && data.trigger === 'mcp-event'))
        throw new HttpError(400, 'This automation does not use an MCP event trigger')
      return { eventTrigger: s.jobs.eventStatus(flow.id) }
    }
    if (command.action === 'previewFromEvent' || command.action === 'runFromEvent') {
      if (policy?.taskId !== taskId || forwardedCaller)
        throw new HttpError(403, 'MCP event input requires the local thread’s active run')
      if (!flow.nodes.some(({ data }) => data.kind === 'trigger' && data.trigger === 'manual'))
        throw new HttpError(400, 'Choose an automation with a Manual trigger')
      const eventInput = () =>
        s.mcpApps.eventAutomationInput({ ...policy, taskId }, command.event, check)
      if (command.action === 'previewFromEvent')
        return dryRunAutomation(
          { flow },
          { workspace: automationWorkspace(s.store), mcpEvent: eventInput() },
        )
      const issues = validateFlow(s, flow, policy)
      if (issues.length) throw new HttpError(400, issues.join('\n'))
      return { id: s.jobs.startFromMcpEvent(flow.id, taskId, command.event, eventInput) }
    }
    if (command.action !== 'run' && command.action !== 'enable')
      throw new HttpError(400, 'Unknown automation action')
    const issues = command.action === 'run' || command.enabled ? validateFlow(s, flow, policy) : []
    if (issues.length && (command.action === 'run' || command.enabled))
      throw new HttpError(400, issues.join('\n'))
    if (command.action === 'run')
      return { id: s.jobs.startManual(command.id, command.requestId, command.subject) }
    return patchWorkspace(
      s,
      {
        collection: 'automations',
        id: flow.id,
        changes: { enabled: { before: flow.enabled, after: command.enabled } },
      },
      `studio:${taskId}`,
      undefined,
      routineActor(taskId, policy, command.source),
    )
  }
  if (part === 'browsers') {
    const command = decode(
      mutableStruct({ action: Schema.String, id: Schema.optional(Schema.String) }),
      value,
    )
    const referenceFor = (id: string) =>
      id.startsWith('[') ? undefined : safeReference(s, 'browser', id)
    if (command.action === 'list') {
      const [runtimeSessions, desktopSessions] = await Promise.all([
        s.browsers.studioList(),
        desktopBrowserList(),
      ])
      return {
        sessions: [...runtimeSessions, ...desktopSessions].map((session) => {
          const reference = referenceFor(session.id)
          return reference ? { ...session, reference } : session
        }),
      }
    }
    if (command.action === 'open') {
      const { url } = decode(mutableStruct({ url: Schema.optional(Schema.String) }), value)
      const id = `studio-browser:${taskId}:${randomUUID()}`
      await s.browsers.open(id, taskId, randomUUID(), url, true)
      return {
        id,
        reference: referenceFor(id),
        ...(await s.browsers.agentCommand(taskId, { action: 'snapshot' }, check, id)),
      }
    }
    if (!command.id) throw new HttpError(400, 'Choose a browser session ID from list or open')
    const desktop = command.id.startsWith(DESKTOP_BROWSER_PREFIX)
    const assertTakeover = () => {
      s.browserTakeover.assertAgentAllowed(taskId)
      if (command.id) s.browserTakeover.assertAgentAllowed(command.id)
    }
    const browserCheck = () => {
      check()
      assertTakeover()
    }
    if (command.action === 'capabilities') {
      const sessions = desktop ? await desktopBrowserList() : await s.browsers.studioList()
      const selected = sessions.find((session) => session.id === command.id)
      check()
      if (!selected) throw new HttpError(404, 'Browser session not found')
      const interactive = [
        'click',
        'fill',
        'type',
        'key',
        'scroll',
        'navigate',
        'evaluate',
        'dialog',
        'viewport',
        'back',
        'forward',
        'reload',
        'close',
      ]
      const actions = [
        'snapshot',
        'elements',
        'screenshot',
        'wait',
        'batch',
        ...(selected.certificateSupported ? ['certificate'] : []),
        ...(desktop
          ? [
              ...('consoleDeltaSupported' in selected && selected.consoleDeltaSupported
                ? ['logs']
                : []),
              ...('focusedFrameOriginSupported' in selected && selected.focusedFrameOriginSupported
                ? ['focus_origin']
                : []),
            ]
          : ['logs', 'network']),
        ...(!policy?.readOnly ? interactive : []),
        ...(!policy?.readOnly ? ['select', 'scroll_into_view', 'hover', 'drag'] : []),
        ...(!policy?.readOnly && policy?.taskId === taskId
          ? desktop
            ? ['upload']
            : ['save_download', 'upload']
          : []),
      ]
      return {
        id: selected.id,
        kind: selected.kind,
        actions,
        scopedSnapshots: !desktop,
        waitConditions: desktop
          ? ['selector', 'url']
          : ['selector', 'url', 'popup', 'dialog', 'file_chooser', 'download'],
        ...(desktop
          ? {
              note: 'Desktop tabs support file input and dropzone uploads; use a runtime browser tab for dynamic file choosers, downloads, frame scoping, and page events.',
            }
          : {}),
      }
    }
    if (command.action === 'upload' || command.action === 'save_download') {
      assertTakeover()
      if (desktop && command.action === 'save_download')
        throw new HttpError(409, 'Choose a runtime browser tab to save downloads.')
      if (policy?.taskId !== taskId)
        throw new HttpError(403, 'Use file transfers on the same computer that owns this thread.')
      if (command.action === 'upload')
        return uploadAgentBrowserFiles(
          s,
          taskId,
          decode(agentBrowserUploadSchema, value),
          browserCheck,
          policy,
          command.id,
        )
      return saveAgentBrowserDownload(
        s,
        taskId,
        decode(agentBrowserSaveSchema, value),
        browserCheck,
        command.id,
      )
    }
    if (command.action === 'certificate') {
      const result = command.id.startsWith(DESKTOP_BROWSER_PREFIX)
        ? await desktopBrowserCommand(command.id, { action: 'certificate' }, check)
        : await s.browsers.studioCertificate(command.id, check)
      if (Buffer.byteLength(JSON.stringify(result)) > 65536)
        throw new HttpError(
          413,
          'The certificate chain exceeds the tool output limit. View it in the Browser workspace.',
        )
      return result
    }
    if (command.action === 'batch') {
      assertTakeover()
      const batch = decode(agentBrowserBatchSchema, value)
      if (policy?.readOnly && browserBatchNeedsWrite(batch.steps, false))
        throw new HttpError(403, 'This agent has read-only Studio Tools access')
      const sessionId = command.id
      return runBrowserBatch(
        batch.steps,
        (step) => {
          assertTakeover()
          if (step.action === 'upload') {
            if (policy?.taskId !== taskId)
              throw new HttpError(
                403,
                'Use file transfers on the same computer that owns this thread.',
              )
            return uploadAgentBrowserFiles(s, taskId, step, browserCheck, policy, sessionId)
          }
          return desktop
            ? desktopBrowserCommand(sessionId, step, browserCheck)
            : s.browsers.agentCommand(taskId, step, browserCheck, sessionId)
        },
        browserCheck,
      )
    }
    if (command.id.startsWith(DESKTOP_BROWSER_PREFIX)) {
      if (command.action === 'logs') {
        const opts = decode(
          mutableStruct({
            after: Schema.optional(Schema.Number),
            generation: Schema.optional(Schema.Number),
            clear: Schema.optional(Schema.Boolean),
          }),
          value,
        )
        try {
          return await desktopBrowserConsoleDelta(command.id, opts, check)
        } catch (error) {
          if (error instanceof HttpError && error.status === 409)
            return {
              entries: [],
              note: 'Update the desktop app on this computer to capture console deltas.',
            }
          throw error
        }
      }
      if (command.action === 'focus_origin') {
        const opts = decode(
          mutableStruct({
            expectedOrigin: Schema.optional(Schema.String),
            requireMatch: Schema.optional(Schema.Boolean),
          }),
          value,
        )
        return desktopBrowserFocusedFrameOrigin(command.id, opts, check)
      }
      assertTakeover()
      return desktopBrowserCommand(
        command.id,
        decode(agentBrowserCommandSchema, value),
        browserCheck,
      )
    }
    if (command.action === 'logs') return s.browsers.studioLogs(command.id)
    assertTakeover()
    return s.browsers.agentCommand(
      taskId,
      decode(agentBrowserCommandSchema, value),
      browserCheck,
      command.id,
    )
  }
  if (part === 'ui') {
    const command = decodeStudioPart('ui', studioUICommandSchema, value)
    const sessions = studioSessions(s)
    if (command.action === 'list') return { sessions: sessions.list() }
    return sessions.command(command.sessionId, command, check)
  }
  if (part === 'diagnostics') {
    const command = decodeStudioPart('diagnostics', studioDiagnosticsCommandSchema, value)
    if (command.action === 'health') return runtimeDiagnostics(s)
    const broker = computerUseBroker(s)
    if (
      broker &&
      (command.action === 'desktop_readiness' || command.action === 'wait_for_desktop_ready')
    ) {
      const result = await broker.waitForReady({
        taskId,
        timeoutMs: command.action === 'desktop_readiness' ? 0 : (command.timeoutMs ?? 10000),
        check,
        signal: policy?.signal,
      })
      check()
      return result
    }
    if (command.action === 'desktop_readiness') {
      const result = await desktopReadiness()
      check()
      return result
    }
    if (command.action === 'wait_for_desktop_ready') {
      const result = await waitFor(
        desktopReadiness,
        ({ state }) => state === 'locked',
        command.timeoutMs ?? 10000,
        check,
      )
      check()
      return result
    }
    if (command.action === 'event') {
      const event = s.activity.event(command.id, command.scope)
      if (!event) throw new HttpError(404, 'Activity event not found')
      const { payload, ...header } = event
      const offset = command.offset ?? 0
      if (offset > payload.length) throw new HttpError(400, 'Offset is outside the event payload')
      const end = offset + 8000
      return {
        ...header,
        payload: payload.slice(offset, end),
        nextOffset: end < payload.length ? end : undefined,
      }
    }
    const offset = command.before === undefined ? 0 : Number(command.before)
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new HttpError(400, 'Invalid activity cursor')
    return s.activity.overview(offset, command.scope, command.toolsOnly, {
      kind: command.kind,
      errorsOnly: command.errorsOnly,
      limit: command.limit,
    })
  }
  throw new HttpError(400, 'Unknown Studio Tools part')
}
export type { StudioToolPart }
