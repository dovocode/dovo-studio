import { Schema } from 'effect'
import { maxValue, mutableStruct } from '../shared/schema.js'
import { agentSchema } from '../workspace.js'

const id = maxValue(Schema.String, 200)

/** A watched thread finished after its parent moved. The source computer sends the result once. */
export const movedWatchResultSchema = mutableStruct({
  targetTaskId: id,
  sourceRuntimeId: id,
  sourceTaskId: id,
  messageId: id,
  childId: id,
  text: maxValue(Schema.String, 200_000),
  /** The access that this watch was started with. The moved parent must still have it. */
  permissions: mutableStruct({
    provider: agentSchema.fields.provider,
    permission: agentSchema.fields.permission,
    approvalPolicy: agentSchema.fields.approvalPolicy,
    sandboxMode: agentSchema.fields.sandboxMode,
  }),
})
export type MovedWatchResult = typeof movedWatchResultSchema.Type
