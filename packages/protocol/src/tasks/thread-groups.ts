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

export const threadGroupSchema = mutableStruct({
  id: uuidSchema,
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  pinned: Schema.Boolean,
  members: maxValue(mutableArray(threadGroupMemberSchema), 50),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type ThreadGroup = Schema.Schema.Type<typeof threadGroupSchema>

export const createThreadGroupSchema = mutableStruct({
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  pinned: Schema.optional(Schema.Boolean),
  members: maxValue(mutableArray(threadGroupMemberSchema), 50),
})
export type CreateThreadGroup = Schema.Schema.Type<typeof createThreadGroupSchema>

export const updateThreadGroupSchema = mutableStruct({
  id: uuidSchema,
  name: Schema.optional(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
  ),
  pinned: Schema.optional(Schema.Boolean),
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
