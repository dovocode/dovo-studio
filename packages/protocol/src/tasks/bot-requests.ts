import { Schema } from 'effect'
import {
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  refine,
  strictStruct,
  uuidSchema,
} from '../shared/schema.js'
import { taskSchema } from '../workspace.js'
import { startsCleanDraft } from './task-message.js'
import {
  botAvatarSchema,
  botDesktopAppsSchema,
  botResourcesSchema,
  botResponsibilitiesSchema,
  botRoleSchema,
  botSchema,
} from './bots.js'
import { botLookAroundConfigSchema } from './bot-look-around.js'

const id = maxValue(minValue(Schema.String, 1), 200)

/** `createTask` uses the thread-start draft shape. A retry with the same request returns the
 * original Bot; another body for the same thread id is rejected. */
export const botCreateSchema = refine(
  strictStruct({
    requestId: uuidSchema,
    createTask: taskSchema,
    role: botRoleSchema,
    responsibilities: botResponsibilitiesSchema,
    /** Optional starter template ID from `CURATED_BOT_TEMPLATES` (v2 atomic instantiation). */
    templateId: Schema.optional(maxValue(minValue(Schema.String, 1), 160)),
    /** Optional initial Bot resources (for example, imported skills). */
    resources: Schema.optional(botResourcesSchema),
  }),
  (input) => startsCleanDraft(input.createTask),
  'A Bot starts from a new empty draft without runtime state',
)
export type BotCreate = Schema.Schema.Type<typeof botCreateSchema>
export const botUpdateSchema = strictStruct({
  id,
  expectedRevision: uuidSchema,
  role: Schema.optional(botRoleSchema),
  responsibilities: Schema.optional(botResponsibilitiesSchema),
  avatar: Schema.optional(Schema.NullOr(botAvatarSchema)),
  backupAgentId: Schema.optional(Schema.NullOr(id)),
  backupAgentIds: Schema.optional(Schema.NullOr(maxValue(mutableArray(id), 5))),
  /** Replaces this Bot's own resources. Stored-secret references keep saved values. */
  resources: Schema.optional(botResourcesSchema),
  /** Toggle whether @mentioning this Bot automatically runs its isolated child thread. */
  autoRunOnMention: Schema.optional(Schema.Boolean),
  desktop: Schema.optional(Schema.Boolean),
  desktopApps: Schema.optional(strictStruct(botDesktopAppsSchema.fields)),
  followedThreadIds: Schema.optional(Schema.NullOr(maxValue(mutableArray(id), 32))),
  /** Configure proactive read-only Look Around mode (null clears override). */
  lookAround: Schema.optional(Schema.NullOr(botLookAroundConfigSchema)),
})
export type BotUpdate = Schema.Schema.Type<typeof botUpdateSchema>
export const botAvatarPreviewSchema = mutableStruct({ avatar: botAvatarSchema })
export const botAvatarUploadSchema = strictStruct({
  id,
  data: maxValue(minValue(Schema.String, 1), 8 * 1024 * 1024),
})
export const botAvatarGenerateSchema = strictStruct({
  id,
  requestId: uuidSchema,
  prompt: maxValue(minValue(Schema.String, 1), 2000),
  /** A temporary session choice; never changes the Bot harness. */
  harnessId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export type BotAvatarGenerate = Schema.Schema.Type<typeof botAvatarGenerateSchema>
export const botContextResetRequestSchema = strictStruct({
  id,
  turnId: id,
  expectedRevision: uuidSchema,
})
/** Revision is the durable receipt: a retry must never archive the next conversation. */
export const botConversationArchiveRequestSchema = strictStruct({
  id,
  expectedRevision: uuidSchema,
  expectedLastMessageId: id,
})
export const botLifecycleSchema = strictStruct({
  id,
  action: Schema.Literals(['pause', 'resume']),
  /** Omit only to act on the current state; a stale revision returns 409. */
  expectedRevision: Schema.optional(uuidSchema),
})
export type BotLifecycle = Schema.Schema.Type<typeof botLifecycleSchema>
/** `revision` and `runtimeInstanceId` match thread-start acknowledgements: a snapshot of
 * that runtime instance at `revision` or later contains this Bot state. */
export const botResultSchema = mutableStruct({
  id,
  bot: botSchema,
  revision: Schema.Number,
  runtimeInstanceId: Schema.String,
})
export type BotResult = Schema.Schema.Type<typeof botResultSchema>
