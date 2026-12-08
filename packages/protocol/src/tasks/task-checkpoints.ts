import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const taskCheckpointStatusSchema = Schema.Literals([
  'todo',
  'in-progress',
  'in-review',
  'blocked',
  'completed',
])
export type TaskCheckpointStatus = Schema.Schema.Type<typeof taskCheckpointStatusSchema>

export const taskStatusCheckpointSchema = mutableStruct({
  status: taskCheckpointStatusSchema,
  summary: maxValue(minValue(Schema.String, 1), 280),
  updatedAt: isoDateTime(Schema.String),
  updatedBy: Schema.Literals(['agent', 'human']),
  turnId: Schema.optional(maxValue(Schema.String, 200)),
})
export type TaskStatusCheckpoint = Schema.Schema.Type<typeof taskStatusCheckpointSchema>

export const taskCheckpointToolInputSchema = mutableStruct({
  action: Schema.Literals(['set', 'clear']),
  status: Schema.optional(taskCheckpointStatusSchema),
  summary: Schema.optional(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 280),
  ),
})
export type TaskCheckpointToolInput = Schema.Schema.Type<typeof taskCheckpointToolInputSchema>

export const taskCheckpointRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  clear: Schema.optional(Schema.Boolean),
  status: Schema.optional(taskCheckpointStatusSchema),
  summary: Schema.optional(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 280),
  ),
})

export const taskCheckpointStatusLabels: Record<TaskCheckpointStatus, string> = {
  todo: 'Todo',
  'in-progress': 'In progress',
  'in-review': 'In review',
  blocked: 'Blocked',
  completed: 'Completed',
}
