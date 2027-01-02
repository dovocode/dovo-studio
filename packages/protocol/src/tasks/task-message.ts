import { Effect, Schema } from 'effect'
import { workspaceDraftHash } from '../runtime/connection/workspace-reconciliation.js'
import {
  decodeResult,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  refine,
} from '../shared/schema.js'
import { attachmentIdsSchema } from '../shared/attachments.js'
import { messageCitationsSchema, replyToReferenceSchema } from '../conversation/citations.js'
import { captainStartIntentSchema } from './captain-schema.js'
import { taskSchema, turnSettingsKey, turnSettingsSchema, type Task } from '../workspace.js'

/** Bind an immediate send to the exact queued input the user reviewed. */
export function queuedMessageVersion(message: NonNullable<Task['queue']>[number]) {
  return workspaceDraftHash(
    JSON.stringify([
      message.id,
      message.text,
      message.attachments?.map((file) => file.id) ?? [],
      turnSettingsKey(message.turnSettings),
      !!message.plan,
      !!message.paused,
    ]),
  )
}

export function canSendQueuedImmediately(
  task: Pick<Task, 'status' | 'activeRunId' | 'archived' | 'archivedAt' | 'machineHandoff'>,
  message: NonNullable<Task['queue']>[number],
) {
  if (task.archived || task.archivedAt || task.machineHandoff || message.steering) return false
  if (task.status !== 'running') return !task.activeRunId
  return !!task.activeRunId && !message.turnSettings && !message.plan
}

/** Compare the composer state observed at Send, independently of the text's delivery identity. */
export function taskDraftIdentity(
  text: string,
  attachmentIds: readonly string[],
  settings: Task['draftTurnSettings'],
  plan: boolean | undefined,
) {
  return workspaceDraftHash(
    JSON.stringify([text.trim(), [...attachmentIds].sort(), turnSettingsKey(settings), !!plan]),
  )
}

export function taskCompactionRequest(
  task: Pick<Task, 'id' | 'sessionId' | 'status' | 'queue' | 'archived' | 'archivedAt'>,
  messageId: string,
  queuePausePreservationSupported: boolean,
) {
  if (
    queuePausePreservationSupported &&
    task.sessionId &&
    !task.archived &&
    !task.archivedAt &&
    (task.status === 'running' || task.queue?.length)
  )
    return {
      path: '/api/tasks/message',
      input: { id: task.id, messageId, text: '/compact', preserveQueuePause: true },
    }
  return { path: '/api/tasks/compact', input: { id: task.id } }
}

const id = maxValue(minValue(Schema.String, 1), 200)
const draftVersion = minValue(maxValue(Schema.String, 64), 64)
export const draftSyncRequestSchema = mutableStruct({
  id,
  write: Schema.optional(
    mutableStruct({
      version: draftVersion,
      text: maxValue(Schema.String, 120000),
    }),
  ),
})
export const draftSyncStateSchema = mutableStruct({
  text: Schema.String,
  version: draftVersion,
  consumed: Schema.Boolean,
})
export type DraftSyncState = typeof draftSyncStateSchema.Type

/** Include the send marker so a delayed write cannot refill a composer after Send. */
export function draftSyncState(
  task: Pick<Task, 'id' | 'draft' | 'draftConsumption' | 'lastPromptAt'>,
): DraftSyncState {
  return {
    text: task.draft,
    version: workspaceDraftHash(
      JSON.stringify([task.id, task.draft, task.draftConsumption?.messageId, task.lastPromptAt]),
    ),
    consumed: !!task.draftConsumption,
  }
}

const messageIdentity = { taskId: id, messageId: id }
export const MESSAGE_OBSERVATION_BATCH_SIZE = 100
export const messageObservationsRequestSchema = mutableStruct({
  messages: maxValue(mutableArray(mutableStruct(messageIdentity)), MESSAGE_OBSERVATION_BATCH_SIZE),
})
export const messageObservationsResultSchema = mutableStruct({
  runtimeInstanceId: Schema.String,
  revision: Schema.Int,
  messages: maxValue(
    mutableArray(
      mutableStruct({
        ...messageIdentity,
        state: Schema.Literals(['present', 'removed', 'unknown']),
      }),
    ),
    MESSAGE_OBSERVATION_BATCH_SIZE,
  ),
})
/** The configuration an unsent draft may carry into a new thread. Every other task field is
 * runtime-owned (queue, history, run, provider, session, recovery, replica and lock state),
 * so a thread start cannot inject it. Clients with other fields create the thread first. */
const threadStartFields = new Set<string>([
  'id',
  'title',
  'status',
  'createdAt',
  'messages',
  'files',
  'draft',
  'example',
  'origin',
  'repositoryId',
  'agentId',
  'agentName',
  'agentIcon',
  'harness',
  'harnessCustomized',
  'agentOverrides',
  'modelSelection',
  'modelSelectionDifficulty',
  'autoProject',
  'autoProjectExecution',
  'draftTurnSettings',
  'draftPlan',
  'execution',
  'existingWorktreePath',
  'worktreeBaseBranch',
  'worktreeFromOrigin',
  'worktreeIncludeChanges',
  'containerSandbox',
  'checkoutBranch',
  'setupCommand',
  'submodules',
  'linkedCheckouts',
  'settleBehavior',
  'archiveAfterSettledDays',
  'pinned',
] satisfies (keyof Task)[])
export const startsCleanDraft = (task: Task) =>
  task.status === 'draft' &&
  !task.example &&
  !task.messages.length &&
  !task.files.length &&
  Object.entries(task).every(([key, value]) => value === undefined || threadStartFields.has(key))
/** One durable submission, including first-message setup on runtimes that advertise it. */
export const taskMessageSchema = refine(
  refine(
    mutableStruct({
      id,
      messageId: id,
      text: maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 120000),
      attachmentIds: attachmentIdsSchema.pipe(
        Schema.withDecodingDefaultType(Effect.sync(() => [])),
      ),
      turnSettings: Schema.optional(turnSettingsSchema),
      review: Schema.optional(Schema.Boolean),
      plan: Schema.optional(Schema.Boolean),
      citations: Schema.optional(messageCitationsSchema),
      replyTo: Schema.optional(replyToReferenceSchema),
      queueOnly: Schema.optional(Schema.Boolean),
      preserveQueuePause: Schema.optional(Schema.Boolean),
      sendNow: Schema.optional(Schema.Boolean),
      /** Explicit mid-run routing intent on Main Thread -> Agent subthread runtimes. */
      intent: Schema.optional(Schema.Literals(['coordinate', 'steer', 'queue'])),
      /** Existing mid-turn assistant reply being applied to the active run without duplicating a Main user message. */
      sourceAssistantMessageId: Schema.optional(id),
      resumeStoppedChild: Schema.optional(Schema.NullOr(id)),
      runId: Schema.optional(id),
      draftIdentity: Schema.optional(draftVersion),
      draftSyncVersion: Schema.optional(draftVersion),
      selectProject: Schema.optional(Schema.Boolean),
      initialTitle: Schema.optional(
        mutableStruct({
          before: Schema.String,
          after: maxValue(minValue(Schema.String, 1), 80),
        }),
      ),
      /** The unsent local draft this message starts, on runtimes with `threadStartSupported`.
       * Attachments upload to an existing thread, so their drafts are still created first. */
      createTask: Schema.optional(taskSchema),
      /** Optional atomic Captain start intent stamped server-side only when creating the draft. */
      captain: Schema.optional(captainStartIntentSchema),
    }),
    (input) => !!input.text || !!input.attachmentIds.length,
    'Add a message or attachment',
  ),
  (input) =>
    (!input.captain || Boolean(input.createTask)) &&
    (!input.createTask ||
      (input.createTask.id === input.id &&
        startsCleanDraft(input.createTask) &&
        !input.attachmentIds.length &&
        !input.runId &&
        !input.sendNow &&
        input.resumeStoppedChild === undefined)),
  'Only a new draft without attachments or runtime state can start with this message',
)

export type MessageDraft = Pick<typeof taskMessageSchema.Type, 'draftIdentity' | 'draftSyncVersion'>

/** A runtime message acknowledgement carries its snapshot cursor. Durable local admission
 * returns `pending` before that cursor is available. A complete snapshot from this runtime
 * instance at or past the cursor can establish that the accepted message was later removed. */
export const threadStartResultSchema = mutableStruct({
  ok: Schema.Boolean,
  pending: Schema.optional(Schema.Boolean),
  revision: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  runtimeInstanceId: Schema.optional(Schema.String),
})

/** Add an unsent local draft to its first message on runtimes with `threadStartSupported`.
 * The message text replaces the draft, so the created thread starts with an empty composer.
 * Returns undefined when the message cannot start the thread, for example with attachments. */
export function threadStartMessage(input: unknown, task: Task) {
  if (input === null || typeof input !== 'object') return undefined
  const createTask: Task = { ...task, draft: '' }
  const message = decodeResult(taskMessageSchema, { ...input, createTask })
  return message.success ? { ...input, createTask } : undefined
}
