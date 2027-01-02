import { Schema } from 'effect'
import { mutableStruct, minValue, maxValue } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)

/** Input schema for the `settle_thread` MCP tool exposed on `dovo_task`. */
export const settleThreadToolInputSchema = mutableStruct({
  action: Schema.Literals(['settle', 'unsettle']),
  /** Target thread ID or studio:<runtime>:thread:<id> reference. Omit to target this thread once the current turn finishes cleanly. */
  id: Schema.optional(id),
  /** Optional paired computer runtimeId when targeting a thread on another computer. */
  runtimeId: Schema.optional(id),
})

export type SettleThreadToolInput = Schema.Schema.Type<typeof settleThreadToolInputSchema>
