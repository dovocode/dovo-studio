import { Schema } from 'effect'
import { mutableStruct, mutableArray, minValue, maxValue } from '../shared/schema.js'
import { agentSchema } from '../workspace.js'
import { connectionSchema } from './connection/runtime.js'
import { studioToolsSchema } from './studio-tools.js'
import { threadParentSchema } from '../tasks/thread-watches.js'

/** Private client-to-local-runtime registration. Never include connections in tool output. */
export const studioPeerRegistrationSchema = mutableStruct({
  sessionId: minValue(Schema.String, 1),
  peers: maxValue(
    mutableArray(
      mutableStruct({
        id: minValue(Schema.String, 1),
        name: minValue(Schema.String, 1),
        connection: connectionSchema,
      }),
    ),
    100,
  ),
  removed: Schema.optional(maxValue(mutableArray(minValue(Schema.String, 1)), 200)),
})
/** A paired credential grants runtime access; this envelope can only narrow it. */
export const studioForwardPolicySchema = mutableStruct({
  permissions: mutableStruct({
    provider: agentSchema.fields.provider,
    permission: agentSchema.fields.permission,
    approvalPolicy: agentSchema.fields.approvalPolicy,
    sandboxMode: agentSchema.fields.sandboxMode,
  }),
  readOnly: Schema.Boolean,
  studioTools: studioToolsSchema,
})
export type StudioForwardPolicy = typeof studioForwardPolicySchema.Type
export const studioThreadCallerSchema = mutableStruct({
  ...threadParentSchema.fields,
  messageId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  bot: Schema.optional(Schema.Boolean),
  coordinationDepth: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
  ),
})
export type StudioThreadCaller = typeof studioThreadCallerSchema.Type
