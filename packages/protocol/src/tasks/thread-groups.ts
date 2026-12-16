import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  uuidSchema,
} from '../shared/schema.js'

export const threadGroupMemberSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  /** Optional runtime/computer ID when grouping threads across paired computers. */
  runtimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export type ThreadGroupMember = Schema.Schema.Type<typeof threadGroupMemberSchema>

export const threadGroupColorSchema = Schema.Literals([
  'default',
  'blue',
  'green',
  'amber',
  'rose',
  'purple',
  'teal',
])
export type ThreadGroupColor = Schema.Schema.Type<typeof threadGroupColorSchema>

export const threadGroupSchema = mutableStruct({
  id: uuidSchema,
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  pinned: Schema.Boolean,
  icon: Schema.optional(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 32)),
  color: Schema.optional(threadGroupColorSchema),
  tint: Schema.optional(Schema.Boolean),
  members: maxValue(mutableArray(threadGroupMemberSchema), 50),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type ThreadGroup = Schema.Schema.Type<typeof threadGroupSchema>

export const createThreadGroupSchema = mutableStruct({
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  pinned: Schema.optional(Schema.Boolean),
  icon: Schema.optional(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 32)),
  color: Schema.optional(threadGroupColorSchema),
  tint: Schema.optional(Schema.Boolean),
  members: maxValue(mutableArray(threadGroupMemberSchema), 50),
})
export type CreateThreadGroup = Schema.Schema.Type<typeof createThreadGroupSchema>

export const updateThreadGroupSchema = mutableStruct({
  id: uuidSchema,
  name: Schema.optional(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  ),
  pinned: Schema.optional(Schema.Boolean),
  icon: Schema.optional(
    Schema.NullOr(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 32)),
  ),
  color: Schema.optional(Schema.NullOr(threadGroupColorSchema)),
  tint: Schema.optional(Schema.Boolean),
  members: Schema.optional(maxValue(mutableArray(threadGroupMemberSchema), 50)),
})
export type UpdateThreadGroup = Schema.Schema.Type<typeof updateThreadGroupSchema>

export interface ThreadGroupRowSummary {
  taskId: string
  runtimeId?: string
  repositoryId?: string
  provider?: string
  model?: string
}

/** Identify which metadata badges differ across siblings in a thread group so rows stay calm. */
export function computeThreadGroupDifferences(rows: readonly ThreadGroupRowSummary[]): {
  showRuntime: boolean
  showProject: boolean
  showProvider: boolean
  showModel: boolean
} {
  const unique = <T>(values: T[]) => new Set(values.filter((v) => v !== undefined)).size > 1
  return {
    showRuntime: unique(rows.map((r) => r.runtimeId)),
    showProject: unique(rows.map((r) => r.repositoryId)),
    showProvider: unique(rows.map((r) => r.provider)),
    showModel: unique(rows.map((r) => r.model)),
  }
}

/** Explicit user- or MCP-managed parent link for grouping a normal thread as a subthread. */
export const threadGroupedParentSchema = mutableStruct({
  threadId: maxValue(minValue(Schema.String, 1), 200),
  /** Optional runtime identity when linking under a parent thread on another paired computer. */
  runtimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Optional short label shown on the subthread row (e.g. "UI", "Tests", "Follow-up"). */
  label: Schema.optional(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 80)),
})
export type ThreadGroupedParent = Schema.Schema.Type<typeof threadGroupedParentSchema>

export const linkSubthreadsRequestSchema = mutableStruct({
  taskIds: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 50),
  parentTaskId: maxValue(minValue(Schema.String, 1), 200),
  parentRuntimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  label: Schema.optional(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 80)),
})
export type LinkSubthreadsRequest = Schema.Schema.Type<typeof linkSubthreadsRequestSchema>

export const unlinkSubthreadsRequestSchema = mutableStruct({
  taskIds: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 50),
})
export type UnlinkSubthreadsRequest = Schema.Schema.Type<typeof unlinkSubthreadsRequestSchema>

/** Input schema for the `thread_grouping` MCP tool exposed on `dovo_task`. */
export const threadGroupingToolInputSchema = mutableStruct({
  action: Schema.Literals([
    'link_subthreads',
    'unlink_subthreads',
    'promote_subthread',
    'detach_subthread',
    'list_tree',
    'create_group',
    'update_group',
    'delete_group',
  ]),
  taskIds: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 50)),
  parentTaskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  parentRuntimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  label: Schema.optional(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 80)),
  rootTaskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  groupId: Schema.optional(uuidSchema),
  name: Schema.optional(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  ),
  pinned: Schema.optional(Schema.Boolean),
  icon: Schema.optional(
    Schema.NullOr(maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 32)),
  ),
  color: Schema.optional(Schema.NullOr(threadGroupColorSchema)),
  tint: Schema.optional(Schema.Boolean),
  members: Schema.optional(maxValue(mutableArray(threadGroupMemberSchema), 50)),
})
export type ThreadGroupingToolInput = Schema.Schema.Type<typeof threadGroupingToolInputSchema>

export type ThreadGroupMemberUrgency = 'needs-input' | 'failed' | 'running' | 'unread' | 'idle'

const URGENCY_RANK: Record<ThreadGroupMemberUrgency, number> = {
  'needs-input': 4,
  failed: 3,
  running: 2,
  unread: 1,
  idle: 0,
}

/** Pick the single most urgent thread status to surface on a collapsed thread group header. */
export function mostUrgentThreadGroupStatus(
  statuses: readonly ThreadGroupMemberUrgency[],
): ThreadGroupMemberUrgency {
  let best: ThreadGroupMemberUrgency = 'idle'
  for (const status of statuses) {
    if (URGENCY_RANK[status] > URGENCY_RANK[best]) best = status
  }
  return best
}

/** Detect whether linking `childIds` under `parentTaskId` would create a self-link or cycle. */
export function wouldCreateThreadParentCycle(
  tasks: ReadonlyArray<{ id: string; groupedParent?: { threadId: string } }>,
  childIds: readonly string[],
  parentTaskId: string,
): { cycle: boolean; offendingTaskId?: string } {
  const childSet = new Set(childIds)
  if (childSet.has(parentTaskId)) {
    return { cycle: true, offendingTaskId: parentTaskId }
  }
  const parentById = new Map<string, string>()
  for (const t of tasks) {
    if (t.groupedParent?.threadId) parentById.set(t.id, t.groupedParent.threadId)
  }
  const visited = new Set<string>()
  let cursor: string | undefined = parentTaskId
  while (cursor && !visited.has(cursor)) {
    if (childSet.has(cursor)) return { cycle: true, offendingTaskId: cursor }
    visited.add(cursor)
    cursor = parentById.get(cursor)
  }
  return { cycle: false }
}
