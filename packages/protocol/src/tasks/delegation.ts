import { Schema } from 'effect'
import { questionAnswersSchema } from '../conversation/workflow/questions.js'
import { mutableStruct, strictStruct, maxValue, minValue } from '../shared/schema.js'
import { agentSchema, providerSchema, executionSchema, type Task } from '../workspace.js'
import type { TaskMetadata } from './task-summary.js'
import {
  compareSubagentsDescending,
  nativeAgentWorking,
  type Subagent,
} from '../conversation/workflow/subagents.js'
const id = maxValue(minValue(Schema.String, 1), 200)
export const subagentScopeSchema = mutableStruct({ taskId: id, parentRunId: Schema.optional(id) })
export const subagentSpawnSchema = strictStruct({
  ...subagentScopeSchema.fields,
  checkoutId: Schema.optional(id),
  runtimeId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  execution: Schema.optional(executionSchema),
  key: maxValue(minValue(Schema.String, 1), 100),
  name: maxValue(minValue(Schema.String, 1), 100),
  prompt: maxValue(minValue(Schema.String, 1), 20000),
  agentId: Schema.optional(id),
  provider: Schema.optional(providerSchema),
  model: Schema.optional(maxValue(Schema.String, 500)),
  reasoning: Schema.optional(maxValue(Schema.String, 100)),
  permission: Schema.optional(agentSchema.fields.permission),
  approvalPolicy: agentSchema.fields.approvalPolicy,
  sandboxMode: agentSchema.fields.sandboxMode,
})
export type SubagentSpawn = Schema.Schema.Type<typeof subagentSpawnSchema>
export const subagentListIncludeSchema = Schema.Literals([
  'agents',
  'inbox',
  'configurations',
  'projects',
  'linkedCheckouts',
])
export const subagentListSchema = mutableStruct({
  ...subagentScopeSchema.fields,
  runtimeId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  include: Schema.optional(Schema.Array(subagentListIncludeSchema)),
  modelsOffset: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  modelsLimit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
})
export const subagentReadSchema = mutableStruct({
  ...subagentScopeSchema.fields,
  id,
  timeoutMs: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 60000 })),
    ),
  ),
  offset: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  maxChars: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 256, maximum: 200000 })),
    ),
  ),
  /** Send the value from the first page so that every page comes from the same reply. */
  resultRevision: Schema.optional(maxValue(Schema.String, 64)),
})
export const subagentWaitSchema = mutableStruct({
  ...subagentScopeSchema.fields,
  id: Schema.optional(id),
  ids: Schema.optional(
    Schema.Array(id).pipe(
      Schema.check(Schema.isMinLength(1)),
      Schema.check(Schema.isMaxLength(12)),
    ),
  ),
  mode: Schema.optional(Schema.Literals(['any', 'all'])),
  timeoutMs: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 60000 })),
    ),
  ),
})
export const subagentSendSchema = mutableStruct({
  ...subagentScopeSchema.fields,
  id,
  key: maxValue(minValue(Schema.String, 1), 100),
  prompt: maxValue(minValue(Schema.String, 1), 20000),
})
export const subagentAnswerSchema = mutableStruct({
  ...subagentScopeSchema.fields,
  id,
  questionId: id,
  /** Omit answers to escalate the existing question to the user. */
  answers: Schema.optional(questionAnswersSchema),
})
export const resumeParentRequestSchema = mutableStruct({
  taskId: id,
})
export const resumeParentResponseSchema = mutableStruct({
  parentTaskId: id,
  resumed: Schema.Boolean,
  inboxCount: Schema.Number,
  running: Schema.Boolean,
  workingChildren: Schema.Number,
})

/** The main conversation is the human notification destination for a local family. */
export function taskInputOwner(tasks: readonly Pick<Task, 'id' | 'delegation'>[], id: string) {
  return indexTaskInputOwners(tasks)(id)
}

export function indexTaskInputOwners(tasks: readonly Pick<Task, 'id' | 'delegation'>[]) {
  const owners = new Map(tasks.map((task) => [task.id, task]))
  return (id: string) => {
    const seen = new Set<string>()
    while (!seen.has(id)) {
      seen.add(id)
      const parent = owners.get(id)?.delegation?.parentTaskId
      if (!parent || !owners.has(parent)) break
      id = parent
    }
    return id
  }
}

/** Cards remain actionable in the child as well as its ancestor conversation. */
export function taskInputVisible(
  tasks: readonly Pick<Task, 'id' | 'delegation'>[],
  viewId: string,
  input: { taskId: string; routing?: 'parent' | 'human' },
) {
  return input.routing !== 'parent' && taskFamilyIds(tasks, viewId).has(input.taskId)
}

/** Review through the paired child, which can link onwards to deeper computers. */
export function taskRemoteHumanInputs(task: Pick<TaskMetadata, 'threadWatches'>) {
  return (task.threadWatches ?? []).flatMap((watch) =>
    watch.delegated && watch.status === 'watching' && !watch.paused && !watch.offline
      ? (watch.snapshot?.humanInputs ?? []).map((input) => ({
          ...input,
          ownerRuntimeIdentity: input.runtimeId,
          ownerTaskId: input.taskId,
          runtimeId: watch.runtimeId,
          // Review through the directly paired child; deeper computers may not be paired to this client.
          taskId: watch.threadId,
          runtimeIdentity: watch.snapshot?.runtimeId ?? input.runtimeId,
          computerName: watch.computerName,
        }))
      : [],
  )
}

/** Never grant a child wider access than its parent, even when selecting a saved preset. */
export function delegatedAccess(
  parent: (typeof agentSchema.Type)['permission'],
  requested: (typeof agentSchema.Type)['permission'],
) {
  const allowed = {
    'read-only': ['read-only'],
    ask: ['read-only', 'ask'],
    'workspace-write': ['read-only', 'ask', 'workspace-write'],
    auto: ['read-only', 'ask', 'workspace-write', 'auto'],
    'full-access': ['read-only', 'ask', 'workspace-write', 'auto', 'full-access'],
  }
  return allowed[parent].includes(requested) ? requested : parent
}

/** A thread owns the lifecycle of every delegated descendant, regardless of attempt. */
export function taskFamilyIds(tasks: readonly Pick<Task, 'id' | 'delegation'>[], id: string) {
  return familyIds(childIds(tasks), id)
}

export function delegatedResultId(childId: string, version?: string) {
  return `subagent-result:${childId}${version ? `:${version}` : ''}`
}

export function stoppedChildVersion(task: Pick<Task, 'delegation'>): string | null | undefined {
  return task.delegation?.completion === 'disposed'
    ? (task.delegation.resultVersion ?? null)
    : undefined
}

/** Includes descendants whose saved results still need a parent turn. */
export function taskFamilyWorking(tasks: readonly TaskMetadata[], id: string) {
  return indexTaskFamilyWorking(tasks)(id)
}

/** Project once per workspace update; progress events must not rescan every family. */
export function indexTaskFamilyWorking(tasks: readonly TaskMetadata[]) {
  const owners = new Map(tasks.map((task) => [task.id, task]))
  const working = new Set<string>()
  const mark = (task: TaskMetadata | undefined) => {
    while (task && !working.has(task.id)) {
      working.add(task.id)
      task = task.delegation ? owners.get(task.delegation.parentTaskId) : undefined
    }
  }
  for (const task of tasks) {
    const acceptsInbox =
      !task.archivedAt && !task.archived && task.status !== 'done' && task.status !== 'cancelled'
    if (
      task.activeRunId ||
      task.status === 'running' ||
      task.status === 'draft' ||
      task.subagents?.some(
        (agent) => nativeAgentWorking(agent) || (acceptsInbox && agent.completion === 'pending'),
      ) ||
      task.threadWatches?.some(
        (watch) =>
          watch.delegated &&
          watch.status === 'watching' &&
          !watch.paused &&
          (watch.offline || watch.snapshot?.phase !== 'completed'),
      ) ||
      (acceptsInbox &&
        (!!task.subagentInbox?.length || task.queue?.some((message) => message.subagentResultId)))
    )
      mark(task)
    if (task.delegation?.completion === 'pending') mark(owners.get(task.delegation.parentTaskId))
  }
  return (id: string) => working.has(id)
}

/** Compare the whole family before stopping: a stale panel must not stop a newer run. */
export function taskFamilyRunToken(tasks: readonly TaskMetadata[], id: string) {
  const ids = taskFamilyIds(tasks, id)
  return JSON.stringify(
    tasks
      .filter((task) => ids.has(task.id))
      .map((task) => [
        task.id,
        task.activeRunId ?? null,
        task.status,
        task.subagents
          ?.filter((agent) => agent.source !== 'dovo')
          .map((agent) => [
            agent.provider,
            agent.sessionId,
            agent.id,
            agent.startedAt,
            agent.status,
            agent.sessionLive,
            agent.completionId,
          ]),
        task.threadWatches
          ?.filter((watch) => watch.delegated)
          .map((watch) => [watch.runtimeId, watch.threadId, watch.status, watch.stopRequested]),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  )
}

function childIds(tasks: readonly Pick<Task, 'id' | 'delegation'>[]) {
  const children = new Map<string, string[]>()
  for (const task of tasks) {
    if (!task.delegation) continue
    const parent = task.delegation.parentTaskId
    const group = children.get(parent) ?? []
    group.push(task.id)
    children.set(parent, group)
  }
  return children
}

function familyIds(children: ReadonlyMap<string, readonly string[]>, id: string) {
  const ids = new Set<string>()
  const pending = [id]
  while (pending.length) {
    const current = pending.pop()!
    if (ids.has(current)) continue
    ids.add(current)
    pending.push(...(children.get(current) ?? []))
  }
  return ids
}

/** Include nested agents in the main thread's overview without hiding their saved results. */
export function taskSubagents(
  task: TaskMetadata,
  tasks: readonly TaskMetadata[],
  workingOnly = false,
): Subagent[] {
  return indexTaskSubagents(tasks)(task, workingOnly)
}

const subagentIndexCache = new WeakMap<
  readonly TaskMetadata[],
  (task: TaskMetadata, workingOnly?: boolean) => Subagent[]
>()
const emptySubagents: Subagent[] = []

/** Build once for a workspace snapshot when rendering many main-thread rows. */
export function indexTaskSubagents(tasks: readonly TaskMetadata[]) {
  const cached = subagentIndexCache.get(tasks)
  if (cached) return cached
  const children = childIds(tasks)
  let owners: Map<string, TaskMetadata> | undefined
  const lookup = (task: TaskMetadata, workingOnly = false): Subagent[] => {
    const hasChildren = children.has(task.id)
    if (!hasChildren && !task.subagents?.length) return emptySubagents
    if (!owners) owners = new Map(tasks.map((item) => [item.id, item]))
    const ids = hasChildren ? familyIds(children, task.id) : undefined
    const records = new Map<string, Subagent>()
    const visit = (id: string, owner: TaskMetadata | undefined) => {
      for (const record of owner?.subagents ?? []) {
        if (
          workingOnly &&
          !(
            nativeAgentWorking(record) ||
            (record.status === 'working' &&
              !record.finishedAt &&
              (record.source === 'dovo' || owner?.status === 'running'))
          )
        )
          continue
        const child = record.source === 'dovo' ? (record.taskId ?? record.id) : undefined
        if (child && (!owners!.has(child) || (ids ? !ids.has(child) : child !== task.id))) continue
        records.set(child ? `dovo:${child}` : `${id}:${record.provider}:${record.id}`, record)
      }
    }
    if (ids) {
      for (const id of ids) visit(id, id === task.id ? task : owners.get(id))
    } else {
      visit(task.id, task)
    }
    if (!records.size) return emptySubagents
    return [...records.values()]
      .map((record, index) => ({ record, index }))
      .sort((a, b) => compareSubagentsDescending(a.record, b.record) || b.index - a.index)
      .map(({ record }) => record)
  }
  subagentIndexCache.set(tasks, lookup)
  return lookup
}

/** Hidden children surface approvals and questions on each visible ancestor. */
export function taskFamilyInputIds(tasks: readonly TaskMetadata[], inputIds: Iterable<string>) {
  const seeds: string[] = []
  for (const id of inputIds) seeds.push(id)
  for (const task of tasks) {
    if (
      task.threadWatches?.some(
        (watch) =>
          watch.status === 'watching' &&
          !watch.offline &&
          !watch.paused &&
          watch.snapshot?.phase === 'needs-input' &&
          (watch.snapshot.humanInputs?.length || !watch.snapshot.questions?.length),
      )
    )
      seeds.push(task.id)
  }
  const input = new Set<string>()
  if (!seeds.length) return input
  const owners = new Map<string, TaskMetadata>()
  for (const task of tasks) owners.set(task.id, task)
  for (const id of seeds) {
    let current: string | undefined = id
    while (current && !input.has(current)) {
      input.add(current)
      const owner = owners.get(current)
      current =
        owner?.delegation?.parentTaskId ?? owner?.sideThread?.parentTaskId ?? owner?.botJob?.botId
    }
  }
  return input
}
