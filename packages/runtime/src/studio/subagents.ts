import { createHash } from 'node:crypto'
import { Schema } from 'effect'
import {
  decode,
  decodeResult,
  defaultTaskHarness,
  delegatedAccess,
  modelReasoningLevels,
  noStudioTools,
  permissionPolicyCapabilities,
  permissionPolicyReadOnly,
  permissionPolicyWithinCeiling,
  providerSchema,
  subagentListSchema,
  subagentReadSchema,
  subagentSendSchema,
  subagentWaitSchema,
  subagentAnswerSchema,
  taskBudgetUsage,
  taskFamilyBudgetUsage,
  taskHarnessSchema,
  threadWatchSnapshotSchema,
  type SubagentSpawn,
  type ThreadWatchSummary,
  type ThreadWatchSnapshot,
  SCRATCH_PROJECT_ID,
  botProjectThread,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { routedStudioTool, studioComputer, studioComputerName } from './peers.js'
import { requireStudioPart, type StudioPolicy } from './tools.js'
import { matchesTargetedChild, targetedChildId } from './subagent-target.js'
import { promoteSubthreadsToNormal } from '../agents/tasks/thread-grouping.js'
import { agentDiscoveryCache } from '../agents/catalogs/discovery-cache.js'
import { configuredModelCatalogKey } from '../agents/catalogs/model-cache.js'

const launches = new WeakMap<Services, Map<string, number>>()
const targetSchema = Schema.Struct({
  runtimeId: Schema.String,
  threadId: Schema.String,
  startError: Schema.optional(Schema.String),
})

function ownedTarget(s: Services, parentId: string, id: string) {
  return s.threadWatch
    .list(parentId)
    .find((watch) => watch.delegated && matchesTargetedChild(s.runtimeId, watch, id))
}
function parentPolicy(s: Services, taskId: string, supplied?: StudioPolicy): StudioPolicy {
  // Targeted children follow the same plan-turn ceiling as local children.
  const parent = s.tasks.delegationCeiling(s.store.taskSummary(taskId))
  if (!parent || (supplied && !permissionPolicyWithinCeiling(supplied.permissions, parent)))
    throw new HttpError(403, 'The parent agent permissions changed; start a fresh turn')
  return {
    permissions: parent,
    readOnly: permissionPolicyReadOnly(parent),
    studioTools: supplied?.studioTools ?? { ...noStudioTools(), threads: true },
  }
}
function targetResult(
  watch: ThreadWatchSummary,
  snapshot = watch.snapshot,
  offline = watch.offline,
  includeResult = true,
) {
  return {
    id: targetedChildId(watch),
    runtimeId: watch.runtimeId,
    threadId: watch.threadId,
    name: snapshot?.title ?? 'Child thread',
    requestedModel: snapshot?.requestedModel,
    executedModel: snapshot?.executedModel,
    status:
      snapshot?.status ??
      snapshot?.phase ??
      (watch.status === 'stopped' ? 'unmonitored' : 'connecting'),
    running:
      !(watch.status === 'stopped' && watch.stopRequested) &&
      !(watch.status === 'completed' && offline) &&
      (offline || !snapshot || snapshot.phase !== 'completed'),
    offline,
    paused: watch.paused,
    stopRequested: watch.stopRequested,
    error: snapshot?.error,
    questions: snapshot?.questions,
    pendingApprovals:
      offline || watch.paused
        ? undefined
        : snapshot?.humanInputs?.filter((input) => input.kind === 'approval').length,
    result:
      includeResult && !watch.paused && snapshot?.phase === 'completed'
        ? snapshot.result
        : undefined,
    resultTruncated: snapshot?.resultTruncated,
  }
}
function admit(s: Services, taskId: string) {
  const parent = s.store.taskSummary(taskId)
  if (parent.budget) {
    const familyChildren = s.store
      .get()
      .tasks.filter((child) => child.delegation?.parentTaskId === taskId)
    const familyUsage = taskFamilyBudgetUsage(parent, familyChildren)
    if (familyUsage.tokenExceeded) {
      throw new HttpError(
        409,
        `Shared parent token budget reached (${familyUsage.tokens ?? 0} / ${parent.budget.tokens}). Raise the budget or finish existing work before spawning another subagent.`,
      )
    }
    if (familyUsage.timeExceeded) {
      throw new HttpError(
        409,
        `Shared parent time budget reached (${Math.round(familyUsage.minutes)}m / ${parent.budget.minutes}m). Raise the budget or finish existing work before spawning another subagent.`,
      )
    }
  }
  const uncertain = s.mutations.uncertainCount(`subagent-target:${taskId}`)
  const activeLocal = s.tasks.subagentList(taskId).filter((child) => child.running)
  const activeTargeted = s.threadWatch
    .list(taskId)
    .filter((watch) => watch.delegated && targetResult(watch).running)
  const count =
    activeLocal.length + activeTargeted.length + uncertain + (launches.get(s)?.get(taskId) ?? 0)
  const maximum = s.preferences.get().maxActiveChildAgents
  if (count >= maximum) {
    const activeIds = [
      ...activeLocal.map((child) => child.id),
      ...activeTargeted.map((watch) => targetedChildId(watch)),
    ]
    throw new HttpError(
      409,
      uncertain
        ? 'A previous child launch is unconfirmed. Retry its original key and arguments before launching more work.'
        : `Wait for a child to finish before launching another (maximum ${maximum} active children${activeIds.length ? `: ${activeIds.join(', ')}` : ''})`,
    )
  }
}

/** Existing in-checkout children remain ordinary Dovo children. Explicit targets own their scope. */
export async function spawnChild(s: Services, input: SubagentSpawn, supplied?: StudioPolicy) {
  const scope = s.tasks.childLaunchScope(input.taskId, input.parentRunId)
  // This computer's own runtime ID is local; a paired computer is owned by its runtime ID.
  const runtimeId =
    studioComputer(s, input.runtimeId, input.taskId)?.id ?? input.runtimeId ?? 'local'
  const targeted = !!input.repositoryId || runtimeId !== 'local'
  if (!targeted) {
    if (input.execution && input.execution !== 'worktree') {
      const parentExecution = s.store.taskSummary(input.taskId).execution
      if (input.execution !== 'main' || parentExecution !== 'main')
        throw new HttpError(
          400,
          'Set repositoryId to create a child in a separate checkout (or omit execution to reuse this thread checkout, or use execution: "worktree" for an isolated worktree)',
        )
    }
    if (input.execution === 'worktree' && input.checkoutId)
      throw new HttpError(400, 'Choose either an inherited checkoutId or execution: "worktree"')
    const retry = s.store
      .get()
      .tasks.some(
        (child) =>
          child.delegation?.parentTaskId === input.taskId &&
          child.delegation.parentRunId === scope.id &&
          child.delegation.key === input.key,
      )
    if (!retry) admit(s, input.taskId)
    return s.tasks.subagentSpawn(input)
  }
  if (input.checkoutId)
    throw new HttpError(400, 'Choose either an inherited checkoutId or a project/computer target')
  const policy = parentPolicy(s, input.taskId, supplied)
  requireStudioPart(s, 'threads', policy)
  const repositoryId = input.repositoryId ?? SCRATCH_PROJECT_ID
  const steering = botProjectThread(!!s.store.taskSummary(input.taskId).bot, repositoryId)
  const request = {
    name: input.name,
    prompt: input.prompt,
    // Receipts fingerprint the caller's arguments, so same-key retries keep matching after upgrades.
    runtimeId: input.runtimeId ?? 'local',
    repositoryId,
    provider: input.provider,
    agentId: input.agentId,
    model: input.model,
    reasoning: input.reasoning,
    permission: input.permission,
    approvalPolicy: input.approvalPolicy,
    sandboxMode: input.sandboxMode,
    execution: input.execution,
  }
  const target = decode(
    targetSchema,
    await s.mutations.execute(
      `subagent-target:${input.taskId}`,
      input.key,
      request,
      async () => {
        admit(s, input.taskId)
        if (
          s.threadWatch.list(input.taskId).filter((watch) => watch.status === 'watching').length >=
          40
        )
          throw new HttpError(429, 'At most 40 thread watches per parent')
        let pending = launches.get(s)
        if (!pending) launches.set(s, (pending = new Map()))
        pending.set(input.taskId, (pending.get(input.taskId) ?? 0) + 1)
        try {
          const control = { ...policy, readOnly: false }
          const discovered = await discoverTargetCached(
            s,
            input.taskId,
            runtimeId,
            repositoryId,
            control,
          )
          if (discovered.capabilities?.targetedSubagents !== 1)
            throw new HttpError(
              409,
              'Update the target runtime before launching targeted child agents',
            )
          if (input.agentId && !discovered.agents.some((agent) => agent.id === input.agentId))
            throw new HttpError(404, 'Named agent configuration not found in the target project')
          const preset = input.agentId
            ? discovered.agents.find((agent) => agent.id === input.agentId)
            : undefined
          if (preset && input.provider && input.provider !== preset.provider)
            throw new HttpError(400, 'The selected configuration uses another harness')
          if (!input.agentId && input.provider === 'acp')
            throw new HttpError(400, 'ACP requires a named configuration on the target computer')
          // Targeted spawns from an ACP parent inherit the target project's configured default
          // agent when neither agentId nor provider is chosen, rather than constructing an empty ACP harness.
          const inheritTarget =
            !input.agentId && !input.provider && policy.permissions.provider === 'acp'
          const requestedPermission = delegatedAccess(
            policy.permissions.permission,
            input.permission ?? policy.permissions.permission,
          )
          const parsedPresetProvider = preset
            ? decodeResult(providerSchema, preset.provider).data
            : undefined
          const targetProvider =
            parsedPresetProvider ?? input.provider ?? policy.permissions.provider
          const sameTargetProvider = targetProvider === policy.permissions.provider
          const targetCapabilities = permissionPolicyCapabilities(targetProvider)
          const strippedTargetApproval = sameTargetProvider
            ? policy.permissions.approvalPolicy
            : policy.permissions.approvalPolicy &&
                targetCapabilities.approvalPolicies.includes(policy.permissions.approvalPolicy)
              ? policy.permissions.approvalPolicy
              : policy.permissions.approvalPolicy === 'on-failure' &&
                  targetCapabilities.approvalPolicies.includes('on-request')
                ? ('on-request' as const)
                : undefined
          const strippedTargetSandbox =
            sameTargetProvider ||
            (policy.permissions.sandboxMode &&
              targetCapabilities.sandboxModes.includes(policy.permissions.sandboxMode))
              ? policy.permissions.sandboxMode
              : undefined
          const canDropTargetControls =
            !sameTargetProvider &&
            !input.approvalPolicy &&
            !input.sandboxMode &&
            permissionPolicyWithinCeiling(policy.permissions, {
              provider: targetProvider,
              permission: requestedPermission,
              approvalPolicy: strippedTargetApproval,
              sandboxMode: strippedTargetSandbox,
            })
          const effectiveApproval =
            input.approvalPolicy ??
            (canDropTargetControls ? strippedTargetApproval : policy.permissions.approvalPolicy)
          const effectiveSandbox =
            input.sandboxMode ??
            (canDropTargetControls ? strippedTargetSandbox : policy.permissions.sandboxMode)
          const harness =
            input.agentId || inheritTarget
              ? undefined
              : decode(taskHarnessSchema, {
                  ...defaultTaskHarness(input.provider ?? policy.permissions.provider),
                  permission: requestedPermission,
                  approvalPolicy: effectiveApproval,
                  sandboxMode: effectiveSandbox,
                  ...(input.model !== undefined ? { model: input.model } : {}),
                  ...(input.reasoning !== undefined ? { reasoning: input.reasoning } : {}),
                })
          if (
            (harness && !permissionPolicyWithinCeiling(policy.permissions, harness)) ||
            (inheritTarget &&
              !permissionPolicyWithinCeiling(policy.permissions, {
                ...policy.permissions,
                permission: requestedPermission,
                approvalPolicy: effectiveApproval,
                sandboxMode: effectiveSandbox,
              }))
          )
            throw new HttpError(403, 'Child permissions cannot exceed their parent')
          scope.signal.throwIfAborted()
          const created = decode(
            Schema.Struct({ id: Schema.String, startError: Schema.optional(Schema.String) }),
            await routedStudioTool(
              s,
              input.taskId,
              'threads',
              {
                action: 'create',
                title: input.name,
                prompt: input.prompt,
                repositoryId,
                agentId: input.agentId,
                harness,
                execution: input.execution,
                coordinationDepth: scope.depth + 1,
                spawnParent: {
                  runtimeId: s.runtimeId,
                  threadId: input.taskId,
                  title: s.store.taskSummary(input.taskId).title.slice(0, 1000),
                  steering: steering || undefined,
                },
                agentOverrides:
                  input.agentId || inheritTarget
                    ? {
                        model: input.model,
                        reasoning:
                          input.reasoning !== undefined
                            ? input.reasoning
                            : input.model !== undefined
                              ? ''
                              : undefined,
                        permission: requestedPermission,
                        approvalPolicy: effectiveApproval ?? null,
                        sandboxMode: effectiveSandbox ?? null,
                      }
                    : undefined,
                start: true,
                watch: false,
                requestId: `child:${createHash('sha256')
                  .update(JSON.stringify([input.taskId, input.key]))
                  .digest('hex')}`,
              },
              runtimeId,
              () => {},
              control,
            ),
          )
          // Keep the reference even if starting fails, or Stop arrives while the request is in flight.
          s.threadWatch.watch(
            input.taskId,
            runtimeId,
            created.id,
            studioComputerName(s, runtimeId),
            policy,
            'spawned',
            true,
            steering,
          )
          const target = { runtimeId, threadId: created.id }
          if (scope.signal.aborted)
            s.threadWatch.requestChildStop(input.taskId, targetedChildId(target))
          return { ...target, startError: created.startError }
        } finally {
          pending.set(input.taskId, Math.max(0, (pending.get(input.taskId) ?? 1) - 1))
        }
      },
      true,
      true,
    ),
  )
  const watch = ownedTarget(s, input.taskId, targetedChildId(target))
  if (!watch)
    throw new HttpError(
      409,
      `Child ${target.threadId} already exists on ${target.runtimeId}; its monitor was removed. Reconnect it with studio_threads watch instead of spawning again.`,
    )
  return {
    ...targetResult(watch, watch.snapshot, watch.offline, false),
    startError: target.startError,
  }
}

export async function listChildren(
  s: Services,
  input: typeof subagentListSchema.Type,
  policy?: StudioPolicy,
) {
  s.tasks.assertToolScope(input.taskId, input.parentRunId)
  const parent = s.store.taskSummary(input.taskId)
  const runtimeId =
    studioComputer(s, input.runtimeId, input.taskId)?.id ?? input.runtimeId ?? 'local'
  const targeted = !!input.repositoryId || runtimeId !== 'local'
  const discovery = targeted
    ? decode(
        Schema.Record(Schema.String, Schema.Unknown),
        await routedStudioTool(
          s,
          input.taskId,
          'discover',
          { repositoryId: input.repositoryId },
          runtimeId,
          () => {},
          parentPolicy(s, input.taskId, policy),
        ),
      )
    : undefined
  return {
    inbox: (parent.subagentInbox ?? []).map((message) => ({
      id: message.subagentResultId,
      notificationId: message.id,
      createdAt: message.createdAt,
    })),
    agents: [
      ...s.tasks.subagentList(input.taskId),
      ...s.threadWatch
        .list(input.taskId)
        .filter((watch) => watch.delegated)
        .map((watch) => targetResult(watch, watch.snapshot, watch.offline, false)),
    ],
    configurations:
      discovery?.agents ??
      (() => {
        const installations = s.acpInstallations.list()
        const { catalogs } = agentDiscoveryCache(s.db, s.agents)
        return s.store.agentsFor(parent.repositoryId).map((agent) => {
          let models: Array<{ id: string; reasoning?: string[] }> | undefined
          let modelsTotal = 0
          let modelsTruncated = false
          let modelsFreshness: 'fresh' | 'cached' | 'empty' | 'error' = 'empty'
          let modelsUpdatedAt: string | undefined
          let modelsError: string | undefined
          try {
            const meta = catalogs.peekWithMeta(
              configuredModelCatalogKey(agent, s.agents, installations),
            )
            const cached = meta?.catalog ?? null
            const visible = cached?.models.filter((entry) => !entry.hidden && entry.id) ?? []
            modelsTotal = visible.length
            if (visible.length) {
              modelsTruncated = visible.length > 16
              modelsFreshness = meta?.fresh ? 'fresh' : 'cached'
              modelsUpdatedAt = meta?.updatedAt
              models = visible.slice(0, 16).map((entry) => {
                const levels = modelReasoningLevels(cached, entry.id).map((level) => level.id)
                return levels.length ? { id: entry.id, reasoning: levels } : { id: entry.id }
              })
            }
          } catch (error) {
            modelsFreshness = 'error'
            modelsError = error instanceof Error ? error.message : String(error)
          }
          return {
            id: agent.id,
            name: agent.name,
            provider: agent.provider,
            model: agent.model,
            permission: agent.permission,
            ...(models ? { models } : {}),
            modelsTotal,
            modelsTruncated,
            modelsFreshness,
            ...(modelsUpdatedAt ? { modelsUpdatedAt } : {}),
            ...(modelsError ? { modelsError } : {}),
          }
        })
      })(),
    projects:
      discovery?.projects ?? s.store.get().repositories.map(({ id, name }) => ({ id, name })),
    linkedCheckouts: parent.linkedCheckouts,
    runtimeId,
  }
}

export async function readChild(
  s: Services,
  input: typeof subagentReadSchema.Type,
  policy?: StudioPolicy,
) {
  s.tasks.assertToolScope(input.taskId, input.parentRunId)
  const watch = ownedTarget(s, input.taskId, input.id)
  if (!watch) return s.tasks.subagentResult(input.taskId, input.id, true, input.parentRunId)
  const resolved = parentPolicy(s, input.taskId, policy)
  requireStudioPart(s, 'threads', resolved)
  if (watch.paused)
    throw new HttpError(403, 'This child monitor is paused by the parent permissions')
  if (watch.status === 'stopped' && watch.stopRequested) return targetResult(watch)
  let snapshot: ThreadWatchSnapshot
  try {
    snapshot = decode(
      threadWatchSnapshotSchema,
      await routedStudioTool(
        s,
        input.taskId,
        'threads',
        { action: 'snapshot', id: watch.threadId },
        watch.runtimeId,
        () => s.tasks.assertToolScope(input.taskId, input.parentRunId),
        { ...resolved, readOnly: true },
        undefined,
        true,
      ),
    )
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    if (error.status < 500 && ![404, 408, 429].includes(error.status)) throw error
    if (watch.snapshot?.phase === 'completed')
      s.threadWatch.acknowledgeChild(
        input.taskId,
        watch.runtimeId,
        watch.threadId,
        watch.snapshot,
        true,
      )
    return {
      ...targetResult(watch, watch.snapshot, true),
      note:
        watch.status === 'completed'
          ? 'Computer unavailable; showing the saved completed result.'
          : 'Computer unavailable; showing last known state. It has not been marked complete.',
    }
  }
  s.threadWatch.acknowledgeChild(input.taskId, watch.runtimeId, watch.threadId, snapshot)
  return targetResult(watch, snapshot, false)
}
export async function waitChild(
  s: Services,
  input: typeof subagentWaitSchema.Type,
  policy?: StudioPolicy,
) {
  const timeoutMs = input.timeoutMs ?? 20000
  if (input.ids?.length) {
    const uniqueIds = [...new Set(input.ids)]
    const mode = input.mode ?? 'any'
    const allLocal = uniqueIds.every((childId) => !ownedTarget(s, input.taskId, childId))
    if (allLocal)
      return s.tasks.subagentWaitMany(input.taskId, uniqueIds, mode, timeoutMs, input.parentRunId)
    const deadline = Date.now() + timeoutMs
    const settled = (result: Awaited<ReturnType<typeof readChild>>) =>
      !result.running ||
      Boolean('questions' in result && result.questions?.length) ||
      Boolean('pendingApprovals' in result && result.pendingApprovals) ||
      Boolean('offline' in result && result.offline)
    const readAll = () =>
      Promise.all(
        uniqueIds.map((childId) =>
          readChild(
            s,
            { taskId: input.taskId, parentRunId: input.parentRunId, id: childId },
            policy,
          ),
        ),
      )
    const done = (children: Awaited<ReturnType<typeof readChild>>[]) =>
      mode === 'all' ? children.every(settled) : children.some(settled)
    let children = await readAll()
    const watchThreadIds = new Set(
      uniqueIds
        .map((id) => ownedTarget(s, input.taskId, id)?.threadId)
        .filter((id): id is string => !!id),
    )
    while (!done(children) && Date.now() < deadline) {
      await waitForThreadWatchOrTimeout(
        s,
        input.taskId,
        watchThreadIds,
        Math.min(2000, deadline - Date.now()),
      )
      children = await readAll()
    }
    const completed = done(children)
    return { mode, completed, timedOut: !completed, children }
  }
  if (!input.id) throw new HttpError(400, 'Choose a child id or ids to wait for')
  if (!ownedTarget(s, input.taskId, input.id))
    return s.tasks.subagentWait(input.taskId, input.id, timeoutMs, input.parentRunId)
  const deadline = Date.now() + timeoutMs
  let result = await readChild(
    s,
    { taskId: input.taskId, parentRunId: input.parentRunId, id: input.id, timeoutMs },
    policy,
  )
  const singleWatchId = ownedTarget(s, input.taskId, input.id)?.threadId
  const singleWatchIds = new Set(singleWatchId ? [singleWatchId] : [])
  while (
    result.running &&
    !('questions' in result && result.questions?.length) &&
    !('pendingApprovals' in result && result.pendingApprovals) &&
    !('offline' in result && result.offline) &&
    Date.now() < deadline
  ) {
    await waitForThreadWatchOrTimeout(
      s,
      input.taskId,
      singleWatchIds,
      Math.min(2000, deadline - Date.now()),
    )
    result = await readChild(
      s,
      { taskId: input.taskId, parentRunId: input.parentRunId, id: input.id, timeoutMs },
      policy,
    )
  }
  return result
}
type DiscoveredTarget = {
  readonly agents: readonly { readonly id: string; readonly provider: string }[]
  readonly capabilities?: { readonly targetedSubagents: number }
}
const DISCOVER_CACHE_TTL_MS = 30_000
const discoverCaches = new WeakMap<
  Services,
  Map<string, { expiresAt: number; value?: DiscoveredTarget; pending?: Promise<DiscoveredTarget> }>
>()

function discoverTargetCached(
  s: Services,
  taskId: string,
  runtimeId: string | undefined,
  repositoryId: string | undefined,
  control: StudioPolicy,
): Promise<DiscoveredTarget> {
  let map = discoverCaches.get(s)
  if (!map) {
    map = new Map()
    discoverCaches.set(s, map)
  }
  const cacheKey = `${runtimeId ?? 'local'}\0${repositoryId ?? ''}`
  const now = Date.now()
  const existing = map.get(cacheKey)
  if (existing?.value && existing.expiresAt > now) {
    return Promise.resolve(existing.value)
  }
  if (existing?.pending) {
    return existing.pending
  }
  const pending = routedStudioTool(
    s,
    taskId,
    'discover',
    { repositoryId: repositoryId === SCRATCH_PROJECT_ID ? undefined : repositoryId },
    runtimeId,
    () => {},
    control,
  ).then(
    (raw) => {
      const value = decode(
        Schema.Struct({
          agents: Schema.Array(Schema.Struct({ id: Schema.String, provider: Schema.String })),
          capabilities: Schema.optional(Schema.Struct({ targetedSubagents: Schema.Number })),
        }),
        raw,
      )
      map.set(cacheKey, { value, expiresAt: Date.now() + DISCOVER_CACHE_TTL_MS })
      return value
    },
    (error) => {
      if (map.get(cacheKey)?.pending === pending) map.delete(cacheKey)
      throw error
    },
  )
  map.set(cacheKey, { expiresAt: now + DISCOVER_CACHE_TTL_MS, pending })
  return pending
}

function waitForThreadWatchOrTimeout(
  s: Services,
  parentTaskId: string,
  watchIds: ReadonlySet<string>,
  timeoutMs: number,
): Promise<void> {
  if (timeoutMs <= 0) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      stop()
      resolve()
    }
    const stop = s.threadWatch.onChanged((changedParentId, changedThreadId) => {
      if (changedParentId === parentTaskId && (!watchIds.size || watchIds.has(changedThreadId))) {
        done()
      }
    })
    const timer = setTimeout(done, timeoutMs)
    timer.unref?.()
  })
}

export async function detachChild(
  s: Services,
  input: typeof subagentReadSchema.Type,
  policy?: StudioPolicy,
) {
  s.tasks.assertToolScope(input.taskId, input.parentRunId)
  if (policy?.readOnly)
    throw new HttpError(403, 'Detaching a child thread is not allowed in read-only mode')
  const watch = ownedTarget(s, input.taskId, input.id)
  if (watch && watch.runtimeId !== 'local' && watch.runtimeId !== s.runtimeId) {
    const resolved = parentPolicy(s, input.taskId, policy)
    requireStudioPart(s, 'threads', resolved)
    if (targetResult(watch).running)
      throw new HttpError(409, 'Wait for or stop the child thread before detaching it.')
    const remoteResult = await routedStudioTool(
      s,
      input.taskId,
      'threads',
      { action: 'detach', id: watch.threadId },
      watch.runtimeId,
      () => s.tasks.assertToolScope(input.taskId, input.parentRunId),
      resolved,
      undefined,
      true,
    )
    s.threadWatch.stop(input.taskId, watch.runtimeId, watch.threadId)
    return {
      ok: true,
      detached: true,
      id: watch.threadId,
      runtimeId: watch.runtimeId,
      result: remoteResult,
    }
  }
  const childId = watch ? watch.threadId : input.id
  if (childId === input.taskId)
    throw new HttpError(409, 'Cannot detach the current thread from itself via subagent_detach.')
  const child = s.store.get().tasks.find((task) => task.id === childId)
  if (!child) throw new HttpError(404, 'Child thread not found on this computer.')
  const ownedLocally =
    Boolean(watch) ||
    child.delegation?.parentTaskId === input.taskId ||
    child.sideThread?.parentTaskId === input.taskId ||
    child.spawnParent?.threadId === input.taskId ||
    child.groupedParent?.threadId === input.taskId
  if (!ownedLocally)
    throw new HttpError(
      403,
      'This thread belongs to another parent. Use studio_threads action="detach" or thread_grouping action="detach_subthread" for non-owned threads.',
    )
  return promoteSubthreadsToNormal(s, { taskIds: [childId] })
}

export async function cancelChild(
  s: Services,
  input: typeof subagentReadSchema.Type,
  policy?: StudioPolicy,
) {
  s.tasks.assertToolScope(input.taskId, input.parentRunId)
  const watch = ownedTarget(s, input.taskId, input.id)
  if (!watch) return s.tasks.subagentCancel(input.taskId, input.id, input.parentRunId)
  const resolved = parentPolicy(s, input.taskId, policy)
  requireStudioPart(s, 'threads', resolved)
  if (watch.paused)
    throw new HttpError(403, 'This child monitor is paused by the parent permissions')
  if (watch.status === 'completed')
    return { ...targetResult(watch), note: 'Child already finished; no cancellation needed.' }
  s.threadWatch.requestChildStop(input.taskId, input.id)
  return {
    ...targetResult(watch),
    stopRequested: true,
    note: 'Stop requested. An offline computer will receive it after reconnecting; cancellation is not yet confirmed.',
  }
}

export async function sendChild(
  s: Services,
  input: typeof subagentSendSchema.Type,
  supplied?: StudioPolicy,
) {
  s.tasks.assertToolScope(input.taskId, input.parentRunId)
  if (!input.prompt.trim()) throw new HttpError(400, 'Add a follow-up prompt')
  const watch = ownedTarget(s, input.taskId, input.id)
  if (!watch) {
    const child = s.tasks.subagentResult(input.taskId, input.id, false, input.parentRunId)
    const messageId = `subagent-send:${createHash('sha256')
      .update(JSON.stringify([input.taskId, input.id, input.key]))
      .digest('hex')}`
    if (!child.running && !s.store.taskSubmission(input.id, messageId)) admit(s, input.taskId)
    return s.tasks.subagentSend(input.taskId, input.id, input.key, input.prompt, input.parentRunId)
  }
  const policy = parentPolicy(s, input.taskId, supplied)
  requireStudioPart(s, 'threads', policy)
  if (watch.paused || watch.stopRequested)
    throw new HttpError(403, 'This child is paused or stopping')
  if (!targetResult(watch).running) admit(s, input.taskId)
  const messageId = `subagent-send:${createHash('sha256')
    .update(JSON.stringify([input.taskId, input.id, input.key]))
    .digest('hex')}`
  await routedStudioTool(
    s,
    input.taskId,
    'threads',
    {
      action: 'send',
      id: watch.threadId,
      text: input.prompt,
      messageId,
    },
    watch.runtimeId,
    () => s.tasks.assertToolScope(input.taskId, input.parentRunId),
    policy,
    undefined,
    true,
  )
  // Clear the prior completion only after the target accepted the follow-up.
  if (watch.snapshot?.phase === 'completed')
    s.threadWatch.acknowledgeChild(input.taskId, watch.runtimeId, watch.threadId, watch.snapshot)
  s.threadWatch.watch(
    input.taskId,
    watch.runtimeId,
    watch.threadId,
    watch.computerName,
    policy,
    watch.relation,
    true,
  )
  return readChild(s, input, supplied)
}

/** Permission approvals and secret fields are deliberately absent from this operation. */
export async function answerChild(
  s: Services,
  input: typeof subagentAnswerSchema.Type,
  supplied?: StudioPolicy,
) {
  s.tasks.assertToolScope(input.taskId, input.parentRunId)
  const watch = ownedTarget(s, input.taskId, input.id)
  if (watch) {
    const policy = parentPolicy(s, input.taskId, supplied)
    if (watch.paused || watch.stopRequested)
      throw new HttpError(403, 'This child is paused or stopping')
    await routedStudioTool(
      s,
      input.taskId,
      'threads',
      {
        action: 'answer-child-question',
        id: watch.threadId,
        questionId: input.questionId,
        answers: input.answers,
      },
      watch.runtimeId,
      () => s.tasks.assertToolScope(input.taskId, input.parentRunId),
      policy,
    )
  } else {
    const child = s.store.taskSummary(input.id)
    if (child.delegation?.parentTaskId !== input.taskId)
      throw new HttpError(403, 'This child belongs to another thread')
    s.questions.answerByParent(child.id, input.questionId, input.answers)
  }
  s.store.updateTask(input.taskId, (parent) => ({
    ...parent,
    subagentInbox: parent.subagentInbox?.filter(
      (message) => message.id !== `subagent-question:${input.questionId}`,
    ),
  }))
  return { ok: true }
}
