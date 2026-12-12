import { Schema, Struct } from 'effect'
import { decode, mutableArray, mutableStruct } from '../../shared/schema.js'
import {
  agentSchema,
  automationSchema,
  messageSchema,
  fileSchema,
  repositorySchema,
  taskSchema,
  turnSchema,
  workspaceSchema,
  type Workspace,
  type Task,
} from '../../workspace.js'
import {
  approvalSchema,
  jobRunSchema,
  snapshotSchema,
  terminalSchema,
  type RuntimeSnapshot,
} from './runtime.js'
import { pendingQuestionSchema } from '../../conversation/workflow/questions.js'
import { pendingSecureInputSchema } from '../../conversation/workflow/secure-input.js'
import { botItemSchema } from '../../tasks/bot-items.js'
import { botSuggestionSchema } from '../../tasks/bot-look-around.js'
import { botRoomSchema } from '../../tasks/bot-rooms.js'
import { activitySchema, activityEventSchema } from '../../automation/activity.js'
const order = mutableArray(Schema.String)

type KeyedFieldDelta<T extends { id: string }> = {
  values: Partial<Omit<T, 'id'>>
  removed: Array<Exclude<keyof T, 'id'> & string>
}
export type KeyedCollectionDelta<T extends { id: string }> = {
  order?: string[]
  changes: Array<{
    id: string
    fields?: T
    fieldDelta?: KeyedFieldDelta<T>
  }>
}
type KeyedDeltaCodec<T extends { id: string }, E extends { readonly id: string }> = {
  fieldDeltaSchema: Schema.Codec<KeyedFieldDelta<T>, unknown>
  deltaSchema: Schema.Codec<KeyedCollectionDelta<T>, unknown>
  assertItem: (input: unknown) => asserts input is T
  _encoded?: E
}

function keyedDeltaSchemas<T extends Schema.Struct<Schema.Struct.Fields>>(
  itemSchema: T,
): KeyedDeltaCodec<
  Schema.Schema.Type<T> & { id: string },
  Schema.Codec.Encoded<T> & { readonly id: string }
> {
  const fieldsWithoutId = itemSchema.mapFields(Struct.omit(['id']))
  const fieldDeltaSchema = mutableStruct({
    values: fieldsWithoutId.mapFields(Struct.map(Schema.optional)),
    removed: mutableArray(Schema.Literals(Object.keys(fieldsWithoutId.fields))),
  })
  const deltaSchema = mutableStruct({
    order: Schema.optional(order),
    changes: mutableArray(
      mutableStruct({
        id: Schema.String,
        fields: Schema.optional(itemSchema),
        fieldDelta: Schema.optional(fieldDeltaSchema),
      }),
    ),
  })
  const assertItem = (input: unknown): asserts input is Schema.Schema.Type<T> & { id: string } =>
    Schema.asserts(itemSchema, input)
  return {
    fieldDeltaSchema: fieldDeltaSchema as unknown as Schema.Codec<
      KeyedFieldDelta<Schema.Schema.Type<T> & { id: string }>,
      unknown
    >,
    deltaSchema: deltaSchema as unknown as Schema.Codec<
      KeyedCollectionDelta<Schema.Schema.Type<T> & { id: string }>,
      unknown
    >,
    assertItem,
  }
}

const agentsKeyed = keyedDeltaSchemas(agentSchema)
const repositoriesKeyed = keyedDeltaSchemas(repositorySchema)
const automationsKeyed = keyedDeltaSchemas(automationSchema)
const terminalsKeyed = keyedDeltaSchemas(terminalSchema)
const runsKeyed = keyedDeltaSchemas(jobRunSchema)
const approvalsKeyed = keyedDeltaSchemas(approvalSchema)
const questionsKeyed = keyedDeltaSchemas(pendingQuestionSchema)
const secureInputsKeyed = keyedDeltaSchemas(pendingSecureInputSchema)
const botItemsKeyed = keyedDeltaSchemas(botItemSchema)
const botSuggestionsKeyed = keyedDeltaSchemas(botSuggestionSchema)
const botRoomsKeyed = keyedDeltaSchemas(botRoomSchema)

export type StateCollectionsDelta = {
  terminals?: KeyedCollectionDelta<Schema.Schema.Type<typeof terminalSchema>>
  runs?: KeyedCollectionDelta<Schema.Schema.Type<typeof jobRunSchema>>
  approvals?: KeyedCollectionDelta<Schema.Schema.Type<typeof approvalSchema>>
  questions?: KeyedCollectionDelta<Schema.Schema.Type<typeof pendingQuestionSchema>>
  secureInputs?: KeyedCollectionDelta<Schema.Schema.Type<typeof pendingSecureInputSchema>>
  botItems?: KeyedCollectionDelta<Schema.Schema.Type<typeof botItemSchema>>
  botSuggestions?: KeyedCollectionDelta<Schema.Schema.Type<typeof botSuggestionSchema>>
  botRooms?: KeyedCollectionDelta<Schema.Schema.Type<typeof botRoomSchema>>
}
const stateCollectionsDeltaSchema: Schema.Codec<StateCollectionsDelta, unknown> = mutableStruct({
  terminals: Schema.optional(terminalsKeyed.deltaSchema),
  runs: Schema.optional(runsKeyed.deltaSchema),
  approvals: Schema.optional(approvalsKeyed.deltaSchema),
  questions: Schema.optional(questionsKeyed.deltaSchema),
  secureInputs: Schema.optional(secureInputsKeyed.deltaSchema),
  botItems: Schema.optional(botItemsKeyed.deltaSchema),
  botSuggestions: Schema.optional(botSuggestionsKeyed.deltaSchema),
  botRooms: Schema.optional(botRoomsKeyed.deltaSchema),
})
type StateCollectionKey = keyof StateCollectionsDelta
const stateCollectionSpecs = {
  terminals: terminalsKeyed,
  runs: runsKeyed,
  approvals: approvalsKeyed,
  questions: questionsKeyed,
  secureInputs: secureInputsKeyed,
  botItems: botItemsKeyed,
  botSuggestions: botSuggestionsKeyed,
  botRooms: botRoomsKeyed,
} as const
const stateCollectionKeys = Object.keys(stateCollectionSpecs) as StateCollectionKey[]
const stateFieldsSchema = snapshotSchema.mapFields(Struct.omit(['workspace', 'revision']))
const stateFieldDeltaSchema = mutableStruct({
  values: stateFieldsSchema.mapFields(Struct.map(Schema.optional)),
  removed: mutableArray(Schema.Literals(Object.keys(stateFieldsSchema.fields))),
})
const turnFieldsSchema = turnSchema.mapFields(Struct.omit(['id']))
const turnFieldDeltaSchema = mutableStruct({
  values: turnFieldsSchema.mapFields(Struct.map(Schema.optional)),
  removed: mutableArray(Schema.Literals(Object.keys(turnFieldsSchema.fields))),
})
const turnsDeltaSchema = mutableStruct({
  order: Schema.optional(order),
  changes: mutableArray(
    mutableStruct({
      id: Schema.String,
      fields: Schema.optional(turnSchema),
      fieldDelta: Schema.optional(turnFieldDeltaSchema),
    }),
  ),
})
const fileUpdatesSchema = fileSchema
  .mapFields(Struct.omit(['path']))
  .mapFields(Struct.map(Schema.optional))
const fileFieldDeltaSchema = mutableStruct({
  values: fileUpdatesSchema,
  removed: mutableArray(Schema.Literals(Object.keys(fileUpdatesSchema.fields))),
})
const filesDeltaSchema = mutableStruct({
  order: Schema.optional(order),
  changes: mutableArray(
    mutableStruct({
      path: Schema.String,
      fields: Schema.optional(fileSchema),
      fieldDelta: Schema.optional(fileFieldDeltaSchema),
    }),
  ),
})
const taskFieldsSchema = taskSchema.mapFields(Struct.omit(['messages']))
const taskUpdatesSchema = taskFieldsSchema
  .mapFields(Struct.omit(['id']))
  .mapFields(Struct.map(Schema.optional))
const taskFieldDeltaSchema = mutableStruct({
  values: taskUpdatesSchema,
  removed: mutableArray(
    Schema.Literals(Object.keys(taskFieldsSchema.mapFields(Struct.omit(['id'])).fields)),
  ),
})
const assertTaskFields: (
  input: unknown,
) => asserts input is Schema.Schema.Type<typeof taskFieldsSchema> = (input) =>
  Schema.asserts(taskFieldsSchema, input)
const assertTurn: (input: unknown) => asserts input is Schema.Schema.Type<typeof turnSchema> = (
  input,
) => Schema.asserts(turnSchema, input)
const assertFile: (input: unknown) => asserts input is Schema.Schema.Type<typeof fileSchema> = (
  input,
) => Schema.asserts(fileSchema, input)
const assertStateFields: (
  input: unknown,
) => asserts input is Schema.Schema.Type<typeof stateFieldsSchema> = (input) =>
  Schema.asserts(stateFieldsSchema, input)
function patchFields<T>(
  previous: object,
  delta: { values: object; removed: readonly string[] },
  assert: (input: unknown) => asserts input is T,
): T {
  const removed = new Set(delta.removed)
  const fields = Object.fromEntries(
    Object.entries({ ...previous, ...delta.values }).filter(([key]) => !removed.has(key)),
  )
  // Validate without decoding/copying unchanged arrays, preserving render identities.
  assert(fields)
  return fields
}
function applyTaskFields(before: Task, delta: Schema.Schema.Type<typeof taskFieldDeltaSchema>) {
  const { messages: _messages, ...previous } = before
  return patchFields(previous, delta, assertTaskFields)
}
const messageFieldsSchema = messageSchema.mapFields(Struct.omit(['text']))
const messageTextPatchSchema = Schema.Union([
  Schema.String,
  mutableStruct({
    length: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
    append: Schema.String,
  }),
])
const messagesSchema = mutableStruct({
  order: Schema.optional(order),
  changes: mutableArray(
    Schema.Union([
      mutableStruct({
        fields: messageFieldsSchema,
        text: messageTextPatchSchema,
      }),
      mutableStruct({
        id: Schema.String,
        text: messageTextPatchSchema,
      }),
    ]),
  ),
})
const snapshotDeltaRawSchema = mutableStruct({
  revision: Schema.optional(snapshotSchema.fields.revision),
  state: Schema.optional(snapshotSchema.mapFields(Struct.omit(['workspace']))),
  stateDelta: Schema.optional(stateFieldDeltaSchema),
  stateCollections: Schema.optional(stateCollectionsDeltaSchema),
  workspace: mutableStruct({
    metadata: Schema.optional(
      workspaceSchema.mapFields(Struct.omit(['tasks', 'agents', 'repositories', 'automations'])),
    ),
    agents: Schema.optional(workspaceSchema.fields.agents),
    agentsDelta: Schema.optional(agentsKeyed.deltaSchema),
    repositories: Schema.optional(workspaceSchema.fields.repositories),
    repositoriesDelta: Schema.optional(repositoriesKeyed.deltaSchema),
    automations: Schema.optional(workspaceSchema.fields.automations),
    automationsDelta: Schema.optional(automationsKeyed.deltaSchema),
    tasks: Schema.optional(
      mutableStruct({
        order: Schema.optional(order),
        changes: mutableArray(
          mutableStruct({
            id: Schema.String,
            updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
            fields: Schema.optional(taskSchema.mapFields(Struct.omit(['messages']))),
            fieldDelta: Schema.optional(taskFieldDeltaSchema),
            turns: Schema.optional(turnsDeltaSchema),
            files: Schema.optional(filesDeltaSchema),
            messages: Schema.optional(messagesSchema),
          }),
        ),
      }),
    ),
  }),
})
export type SnapshotDelta = Schema.Schema.Type<typeof snapshotDeltaRawSchema>
export const snapshotDeltaSchema: Schema.Codec<SnapshotDelta, unknown> = snapshotDeltaRawSchema
const cursor = {
  epoch: Schema.String,
  sequence: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
}
export const activityDeltaSchema = mutableStruct({
  order: Schema.optional(order),
  changes: mutableArray(
    mutableStruct({
      fields: activityEventSchema.mapFields(Struct.omit(['payload'])),
      payload: Schema.Union([
        Schema.String,
        mutableStruct({
          length: Schema.Number.pipe(
            Schema.check(Schema.isInt()),
            Schema.check(Schema.isGreaterThanOrEqualTo(0)),
          ),
          offset: Schema.Number.pipe(
            Schema.check(Schema.isInt()),
            Schema.check(Schema.isGreaterThanOrEqualTo(0)),
          ),
          remove: Schema.Number.pipe(
            Schema.check(Schema.isInt()),
            Schema.check(Schema.isGreaterThanOrEqualTo(0)),
          ),
          insert: Schema.String,
        }),
      ]),
    }),
  ),
})
// Name the payload codecs so declaration emit does not expand the whole workspace schema
// again inside each frame variant. Their decoded and encoded types remain checked here.
const syncSnapshotSchema: Schema.Codec<RuntimeSnapshot, (typeof snapshotSchema)['Encoded']> =
  snapshotSchema
const syncDeltaSchema: Schema.Codec<SnapshotDelta, (typeof snapshotDeltaSchema)['Encoded']> =
  snapshotDeltaSchema
const syncFrameRawSchema = Schema.Union([
  mutableStruct({ type: Schema.Literal('watch-ack'), watchId: cursor.sequence }),
  mutableStruct({
    type: Schema.Literal('snapshot'),
    ...cursor,
    tag: Schema.String,
    snapshot: syncSnapshotSchema,
  }),
  mutableStruct({
    type: Schema.Literal('delta'),
    ...cursor,
    tag: Schema.String,
    base: Schema.Number,
    delta: syncDeltaSchema,
  }),
  // Opt-in handoff between scoped views. The predecessor belongs to the old
  // view; the destination cursor can have a different epoch and sequence.
  mutableStruct({
    type: Schema.Literal('selection'),
    ...cursor,
    previousEpoch: Schema.String,
    base: Schema.Number,
    tag: Schema.String,
    delta: syncDeltaSchema,
  }),
  // A format-6 client retained this exact scoped snapshot. Select it before replay.
  mutableStruct({ type: Schema.Literal('selection-resume'), ...cursor, through: cursor.sequence }),
  mutableStruct({
    type: Schema.Literal('activity'),
    scope: Schema.String,
    order,
    events: activitySchema.fields.events,
  }),
  mutableStruct({
    type: Schema.Literal('activity-delta'),
    scope: Schema.String,
    delta: activityDeltaSchema,
  }),
  mutableStruct({ type: Schema.Literal('heartbeat'), ...cursor }),
  mutableStruct({ type: Schema.Literal('progress'), phase: Schema.Literal('building') }),
])
export type SyncFrame = Schema.Schema.Type<typeof syncFrameRawSchema>
export const syncFrameSchema: Schema.Codec<SyncFrame, unknown> = syncFrameRawSchema
export const syncInputSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('resume'),
    epoch: Schema.optional(Schema.String),
    sequence: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
      ),
    ),
  }),
  mutableStruct({
    type: Schema.Literal('watch'),
    watchId: Schema.optional(cursor.sequence),
    selectionDelta: Schema.optional(Schema.Literal(true)),
    resume: Schema.optional(mutableStruct(cursor)),
    tasks: Schema.optional(
      mutableArray(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))).pipe(
        Schema.check(Schema.isMaxLength(8)),
      ),
    ),
    scopes: mutableArray(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))).pipe(
      Schema.check(Schema.isMaxLength(8)),
    ),
    detailScopes: Schema.optional(
      mutableArray(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))).pipe(
        Schema.check(Schema.isMaxLength(8)),
      ),
    ),
  }),
])
export const syncTicketRequestSchema = mutableStruct({
  resume: Schema.optional(
    mutableStruct({
      epoch: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))),
      sequence: Schema.optional(cursor.sequence),
    }),
  ),
  scopes: Schema.optional(
    mutableArray(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))).pipe(
      Schema.check(Schema.isMaxLength(8)),
    ),
  ),
  detailScopes: Schema.optional(
    mutableArray(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))).pipe(
      Schema.check(Schema.isMaxLength(8)),
    ),
  ),
})
export type SyncTicketRequest = Schema.Schema.Type<typeof syncTicketRequestSchema>
export const syncTicketSchema = mutableStruct({
  ticket: Schema.String,
  runtimeInstanceId: Schema.optional(Schema.String),
  format: Schema.optional(Schema.Number),
  resumeHeartbeat: Schema.optional(Schema.Literal(true)),
  autoResume: Schema.optional(Schema.Literal(true)),
  identityProbe: Schema.optional(Schema.Literal(true)),
  progress: Schema.optional(Schema.Literal(true)),
})
function taskMetadata(
  { messages: _messages, updatedAt, turns, ...metadata }: Task,
  compact: boolean,
  incremental: boolean,
  fileUpdates = false,
) {
  const { files, ...rest } = metadata
  return {
    ...rest,
    ...(!fileUpdates ? { files } : {}),
    ...(!compact ? { updatedAt } : {}),
    ...(!incremental ? { turns } : {}),
  }
}
function equalArrayItems(a: readonly unknown[], b: readonly unknown[]) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false
  return true
}
const equal = (a: unknown, b: unknown) =>
  a === b ||
  (Array.isArray(a) && Array.isArray(b) && equalArrayItems(a, b)) ||
  JSON.stringify(a) === JSON.stringify(b)
// Streaming replaces a task, but usually shares its files, turns and other large fields.
// Compare those references before serializing any changed field. Undefined and missing
// properties are equivalent on the wire, just as they are with JSON.stringify.
function equalFields(a: object, b: object) {
  const entries: [string, unknown][] = Object.entries(a).filter(([, value]) => value !== undefined)
  return (
    entries.length === Object.values(b).filter((value) => value !== undefined).length &&
    entries.every(([key, value]) => Object.hasOwn(b, key) && equal(value, Reflect.get(b, key)))
  )
}
const stateMetadata = ({ revision: _revision, ...metadata }: Omit<RuntimeSnapshot, 'workspace'>) =>
  metadata
function changedFields(previous: object, next: object) {
  return {
    values: Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) => value !== undefined && !equal(value, Reflect.get(previous, key)),
      ),
    ),
    removed: Object.keys(previous).filter(
      (key) => Reflect.get(previous, key) !== undefined && Reflect.get(next, key) === undefined,
    ),
  }
}
function turnDelta(
  previous: Task['turns'],
  next: NonNullable<Task['turns']>,
): Schema.Schema.Type<typeof turnsDeltaSchema> | undefined {
  if (previous === next) return undefined
  const old = new Map(previous?.map((turn) => [turn.id, turn]))
  const changes: Schema.Schema.Type<typeof turnsDeltaSchema>['changes'] = []
  for (const turn of next) {
    const before = old.get(turn.id)
    if (before && (before === turn || equalFields(before, turn))) continue
    changes.push({
      id: turn.id,
      ...(before
        ? { fieldDelta: decode(turnFieldDeltaSchema, changedFields(before, turn)) }
        : { fields: turn }),
    })
  }
  const orderChanged = !equal(
    previous?.map((turn) => turn.id),
    next.map((turn) => turn.id),
  )
  if (!orderChanged && !changes.length) return undefined
  return { ...(orderChanged ? { order: next.map((turn) => turn.id) } : {}), changes }
}
function fileDelta(previous: Task['files'], next: Task['files']) {
  if (previous === next) return undefined
  const old = new Map(previous.map((file) => [file.path, file]))
  const changes: Schema.Schema.Type<typeof filesDeltaSchema>['changes'] = []
  for (const file of next) {
    const before = old.get(file.path)
    if (before && (before === file || equalFields(before, file))) continue
    const { path: _path, ...fields } = file
    const { path: _oldPath, ...oldFields } = before ?? { path: file.path }
    changes.push({
      path: file.path,
      ...(before
        ? { fieldDelta: decode(fileFieldDeltaSchema, changedFields(oldFields, fields)) }
        : { fields: file }),
    })
  }
  const orderChanged = !equal(
    previous.map((file) => file.path),
    next.map((file) => file.path),
  )
  if (!orderChanged && !changes.length) return undefined
  return { ...(orderChanged ? { order: next.map((file) => file.path) } : {}), changes }
}
type KeyedDeltaSpec<T extends { id: string }, FD, D> = {
  fieldDeltaSchema: Schema.Codec<FD, unknown>
  deltaSchema: Schema.Codec<D, unknown>
  assertItem: (input: unknown) => asserts input is T
}
type KeyedDelta<T extends { id: string }> = {
  order?: string[]
  changes: Array<{
    id: string
    fields?: T
    fieldDelta?: { values: Record<string, unknown>; removed: string[] }
  }>
}
function hasUniqueIds<T extends { id: string }>(items: readonly T[]) {
  if (items.length <= 1) return true
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) return false
    seen.add(item.id)
  }
  return true
}
function diffKeyedCollection<T extends { id: string }, FD, D>(
  previous: readonly T[] | undefined,
  next: readonly T[] | undefined,
  spec: KeyedDeltaSpec<T, FD, D>,
): { kind: 'unchanged' } | { kind: 'full' } | { kind: 'delta'; delta: D } {
  if (previous === next) return { kind: 'unchanged' }
  if (!previous || !next || !hasUniqueIds(previous) || !hasUniqueIds(next)) return { kind: 'full' }
  const old = new Map(previous.map((item) => [item.id, item]))
  const changes: Array<{ id: string; fields?: T; fieldDelta?: FD }> = []
  for (const item of next) {
    const before = old.get(item.id)
    if (before && (before === item || equalFields(before, item))) continue
    changes.push({
      id: item.id,
      ...(before
        ? { fieldDelta: decode(spec.fieldDeltaSchema, changedFields(before, item)) }
        : { fields: item }),
    })
  }
  const orderChanged = !equal(
    previous.map((item) => item.id),
    next.map((item) => item.id),
  )
  if (!orderChanged && !changes.length) return { kind: 'unchanged' }
  return {
    kind: 'delta',
    delta: {
      ...(orderChanged ? { order: next.map((item) => item.id) } : {}),
      changes,
    } as D,
  }
}
function applyKeyedCollection<T extends { id: string }>(
  previous: readonly T[] | undefined,
  delta: KeyedDelta<T>,
  assertItem: (input: unknown) => asserts input is T,
  label: string,
): T[] {
  if (!previous) throw new Error(`Sync ${label} baseline is missing`)
  const byId = new Map(previous.map((item) => [item.id, item]))
  if (byId.size !== previous.length) throw new Error(`Sync ${label} baseline has duplicate IDs`)
  const changed = new Set<string>()
  for (const update of delta.changes) {
    if (changed.has(update.id)) throw new Error(`Sync ${label} changes have duplicate IDs`)
    changed.add(update.id)
    const last = byId.get(update.id)
    if (update.fieldDelta && (!last || update.fields))
      throw new Error(`Sync ${label} baseline is missing or ambiguous`)
    if (!last && !delta.order) throw new Error(`Sync ${label} order is missing`)
    const item =
      update.fieldDelta && last ? patchFields(last, update.fieldDelta, assertItem) : update.fields
    if (!item || item.id !== update.id) throw new Error(`Sync ${label} identity does not match`)
    byId.set(update.id, item)
  }
  const ids = delta.order ?? previous.map((item) => item.id)
  const orderedIds = new Set(ids)
  if (orderedIds.size !== ids.length) throw new Error(`Sync ${label} order has duplicate IDs`)
  if ([...changed].some((id) => !orderedIds.has(id)))
    throw new Error(`Sync ${label} change is outside its order`)
  return ids.map((id) => {
    const item = byId.get(id)
    if (!item) throw new Error(`Sync ${label} baseline is missing`)
    return item
  })
}
export function snapshotDelta(
  previous: RuntimeSnapshot,
  next: RuntimeSnapshot,
  compact = false,
  fieldUpdates = false,
  incremental = false,
  fileUpdates = false,
  collectionUpdates = false,
): SnapshotDelta {
  const { workspace, ...state } = next
  const { tasks, agents, repositories, automations, ...metadata } = workspace
  const old = new Map(previous.workspace.tasks.map((task) => [task.id, task]))
  const changes: NonNullable<SnapshotDelta['workspace']['tasks']>['changes'] = []
  for (const task of tasks) {
    const before = old.get(task.id)
    if (before === task) continue
    const { messages, ...fields } = task
    const { messages: oldMessages, ...oldFields } = before ?? { messages: [] }
    // Old snapshots with duplicate paths retain their atomic representation. A path-based
    // patch must never merge two entries or silently drop their order.
    const patchFiles = !!(
      fileUpdates &&
      fieldUpdates &&
      before &&
      (before.files === task.files ||
        (new Set(before.files.map((file) => file.path)).size === before.files.length &&
          new Set(task.files.map((file) => file.path)).size === task.files.length))
    )
    const files = patchFiles && before ? fileDelta(before.files, task.files) : undefined
    const turns =
      incremental && fieldUpdates && before && task.turns !== undefined
        ? turnDelta(before.turns, task.turns)
        : undefined
    const fieldsChanged =
      !before ||
      !!turns ||
      !!files ||
      (incremental && before.turns !== undefined && task.turns === undefined) ||
      !equalFields(
        taskMetadata(task, compact, incremental && fieldUpdates, patchFiles),
        taskMetadata(before, compact, incremental && fieldUpdates, patchFiles),
      )
    const updatedAtChanged =
      compact && before && !fieldsChanged && task.updatedAt !== before.updatedAt
    const messageChanges: Schema.Schema.Type<typeof messagesSchema>['changes'] = []
    let messageOrderChanged = false
    if (messages !== oldMessages) {
      const oldById = new Map(oldMessages.map((message) => [message.id, message]))
      for (const message of messages) {
        const last = oldById.get(message.id)
        if (last === message) continue
        const { text, ...messageFields } = message
        const { text: oldText, ...oldMessageFields } = last ?? { text: undefined }
        const sameFields = !!last && equalFields(messageFields, oldMessageFields)
        if (last && text === oldText && sameFields) continue
        const textPatch =
          last && text.startsWith(last.text)
            ? { length: last.text.length, append: text.slice(last.text.length) }
            : text
        messageChanges.push(
          collectionUpdates && sameFields
            ? { id: message.id, text: textPatch }
            : { fields: messageFields, text: textPatch },
        )
      }
      messageOrderChanged = !equal(
        oldMessages.map((message) => message.id),
        messages.map((message) => message.id),
      )
    }
    const messagesChanged = messageChanges.length > 0 || messageOrderChanged
    const fieldDelta =
      fieldsChanged && fieldUpdates && before
        ? decode(taskFieldDeltaSchema, {
            values: Object.fromEntries(
              Object.entries(fields).filter(
                ([key, value]) =>
                  key !== 'id' &&
                  !(key === 'turns' && turns) &&
                  !(key === 'files' && patchFiles) &&
                  value !== undefined &&
                  !equal(value, Reflect.get(oldFields, key)),
              ),
            ),
            removed: Object.keys(oldFields).filter(
              (key) =>
                key !== 'id' &&
                Reflect.get(oldFields, key) !== undefined &&
                Reflect.get(fields, key) === undefined,
            ),
          })
        : undefined
    if (fieldsChanged || messagesChanged || updatedAtChanged)
      changes.push({
        id: task.id,
        ...(updatedAtChanged ? { updatedAt: task.updatedAt ?? null } : {}),
        ...(fieldDelta
          ? Object.keys(fieldDelta.values).length || fieldDelta.removed.length
            ? { fieldDelta }
            : {}
          : fieldsChanged
            ? { fields }
            : {}),
        ...(turns ? { turns } : {}),
        ...(files ? { files } : {}),
        ...(messagesChanged
          ? {
              messages: {
                ...(!compact || messageOrderChanged
                  ? { order: messages.map((message) => message.id) }
                  : {}),
                changes: messageChanges,
              },
            }
          : {}),
      })
  }
  const { workspace: previousWorkspace, ...oldState } = previous
  const {
    tasks: _tasks,
    agents: _agents,
    repositories: _repositories,
    automations: _automations,
    ...oldMetadata
  } = previousWorkspace
  const taskOrderChanged = !equal(
    previous.workspace.tasks.map((task) => task.id),
    tasks.map((task) => task.id),
  )
  const agentsDiff = collectionUpdates
    ? diffKeyedCollection(previous.workspace.agents, agents, agentsKeyed)
    : equal(previous.workspace.agents, agents)
      ? ({ kind: 'unchanged' } as const)
      : ({ kind: 'full' } as const)
  const repositoriesDiff = collectionUpdates
    ? diffKeyedCollection(previous.workspace.repositories, repositories, repositoriesKeyed)
    : equal(previous.workspace.repositories, repositories)
      ? ({ kind: 'unchanged' } as const)
      : ({ kind: 'full' } as const)
  const automationsDiff = collectionUpdates
    ? diffKeyedCollection(previous.workspace.automations, automations, automationsKeyed)
    : equal(previous.workspace.automations, automations)
      ? ({ kind: 'unchanged' } as const)
      : ({ kind: 'full' } as const)
  const nextStateMeta = stateMetadata(state)
  const prevStateMeta = stateMetadata(oldState)
  const stateCollections: Record<string, unknown> = {}
  const patchedStateKeys = new Set<string>()
  if (incremental && collectionUpdates) {
    for (const key of stateCollectionKeys) {
      const prevItems = Reflect.get(prevStateMeta, key) as readonly { id: string }[] | undefined
      const nextItems = Reflect.get(nextStateMeta, key) as readonly { id: string }[] | undefined
      const spec = stateCollectionSpecs[key] as unknown as KeyedDeltaSpec<
        { id: string },
        unknown,
        unknown
      >
      const diff = diffKeyedCollection(prevItems, nextItems, spec)
      if (diff.kind === 'delta') {
        stateCollections[key] = diff.delta
        patchedStateKeys.add(key)
      }
    }
  }
  const hasStateCollections = patchedStateKeys.size > 0
  let stateDelta: Schema.Schema.Type<typeof stateFieldDeltaSchema> | undefined
  if (incremental) {
    const rawDelta = changedFields(prevStateMeta, nextStateMeta)
    if (hasStateCollections) {
      for (const key of patchedStateKeys) delete rawDelta.values[key]
      rawDelta.removed = rawDelta.removed.filter((key) => !patchedStateKeys.has(key))
    }
    if (Object.keys(rawDelta.values).length || rawDelta.removed.length)
      stateDelta = decode(stateFieldDeltaSchema, rawDelta)
  }
  return {
    ...(incremental
      ? {
          ...(stateDelta ? { stateDelta } : {}),
          ...(hasStateCollections
            ? {
                stateCollections: stateCollections as Schema.Schema.Type<
                  typeof stateCollectionsDeltaSchema
                >,
              }
            : {}),
        }
      : !compact || !equalFields(nextStateMeta, prevStateMeta)
        ? { state }
        : {}),
    ...((compact || incremental) && state.revision !== oldState.revision
      ? { revision: state.revision }
      : {}),
    workspace: {
      ...(!compact || !equalFields(metadata, oldMetadata) ? { metadata } : {}),
      ...(agentsDiff.kind === 'delta'
        ? { agentsDelta: agentsDiff.delta }
        : agentsDiff.kind === 'full'
          ? { agents }
          : {}),
      ...(repositoriesDiff.kind === 'delta'
        ? { repositoriesDelta: repositoriesDiff.delta }
        : repositoriesDiff.kind === 'full'
          ? { repositories }
          : {}),
      ...(automationsDiff.kind === 'delta'
        ? { automationsDelta: automationsDiff.delta }
        : automationsDiff.kind === 'full'
          ? { automations }
          : {}),
      ...(changes.length || taskOrderChanged
        ? {
            tasks: {
              ...(!compact || taskOrderChanged ? { order: tasks.map((task) => task.id) } : {}),
              changes,
            },
          }
        : {}),
    },
  }
}
export function applySnapshotDelta(
  previous: RuntimeSnapshot,
  delta: SnapshotDelta,
): RuntimeSnapshot {
  if (delta.state && (delta.stateDelta || delta.stateCollections))
    throw new Error('Sync state baseline is ambiguous')
  const { workspace: _workspace, ...previousState } = previous
  let state: Omit<RuntimeSnapshot, 'workspace'> = delta.stateDelta
    ? {
        ...patchFields(stateMetadata(previousState), delta.stateDelta, assertStateFields),
        revision: previous.revision,
      }
    : (delta.state ?? previousState)
  if (delta.stateCollections) {
    const patched: Record<string, unknown> = { ...state }
    for (const key of stateCollectionKeys) {
      const collectionDelta = delta.stateCollections[key]
      if (!collectionDelta) continue
      if (delta.stateDelta?.values && Reflect.get(delta.stateDelta.values, key) !== undefined)
        throw new Error(`Sync ${key} baseline is ambiguous`)
      if (delta.stateDelta?.removed.includes(key))
        throw new Error(`Sync ${key} baseline is ambiguous`)
      const prevItems = Reflect.get(previousState, key) as readonly { id: string }[] | undefined
      const spec = stateCollectionSpecs[key] as unknown as KeyedDeltaSpec<
        { id: string },
        unknown,
        unknown
      >
      patched[key] = applyKeyedCollection(
        prevItems,
        collectionDelta as KeyedDelta<{ id: string }>,
        spec.assertItem,
        key,
      )
    }
    state = patched as Omit<RuntimeSnapshot, 'workspace'>
  }
  const revision = delta.revision ?? delta.state?.revision ?? previous.revision
  // Terminal/status changes do not rebuild the thread workspace or its lookup map.
  if (Object.values(delta.workspace).every((value) => value === undefined))
    return { ...state, revision, workspace: previous.workspace }
  if (delta.workspace.agents && delta.workspace.agentsDelta)
    throw new Error('Sync agents baseline is ambiguous')
  if (delta.workspace.repositories && delta.workspace.repositoriesDelta)
    throw new Error('Sync repositories baseline is ambiguous')
  if (delta.workspace.automations && delta.workspace.automationsDelta)
    throw new Error('Sync automations baseline is ambiguous')
  const tasks = new Map(
    delta.workspace.tasks ? previous.workspace.tasks.map((task) => [task.id, task]) : [],
  )
  for (const change of delta.workspace.tasks?.changes ?? []) {
    const before = tasks.get(change.id)
    if (change.fieldDelta && (!before || change.fields))
      throw new Error('Sync field baseline is missing or ambiguous')
    const fields =
      change.fieldDelta && before
        ? applyTaskFields(before, change.fieldDelta)
        : (change.fields ?? before)
    if (!fields || fields.id !== change.id) throw new Error('Sync task baseline is missing')
    let files: Task['files'] | undefined
    if (change.files) {
      if (
        !before ||
        change.fields ||
        change.fieldDelta?.values.files !== undefined ||
        change.fieldDelta?.removed.includes('files')
      )
        throw new Error('Sync file baseline is missing or ambiguous')
      const byPath = new Map(before.files.map((file) => [file.path, file]))
      if (byPath.size !== before.files.length)
        throw new Error('Sync file baseline has duplicate paths')
      const changed = new Set<string>()
      for (const update of change.files.changes) {
        if (changed.has(update.path)) throw new Error('Sync file changes have duplicate paths')
        changed.add(update.path)
        const last = byPath.get(update.path)
        if (update.fieldDelta && (!last || update.fields))
          throw new Error('Sync file baseline is missing or ambiguous')
        if (!last && !change.files.order) throw new Error('Sync file order is missing')
        const file =
          update.fieldDelta && last
            ? patchFields(last, update.fieldDelta, assertFile)
            : update.fields
        if (!file || file.path !== update.path) throw new Error('Sync file identity does not match')
        byPath.set(update.path, file)
      }
      const paths = change.files.order ?? before.files.map((file) => file.path)
      const orderedPaths = new Set(paths)
      if (orderedPaths.size !== paths.length) throw new Error('Sync file order has duplicate paths')
      if ([...changed].some((path) => !orderedPaths.has(path)))
        throw new Error('Sync file change is outside its order')
      files = paths.map((path) => {
        const file = byPath.get(path)
        if (!file) throw new Error('Sync file baseline is missing')
        return file
      })
    }
    let turns: Task['turns']
    if (change.turns) {
      if (
        !before ||
        change.fields ||
        change.fieldDelta?.values.turns !== undefined ||
        change.fieldDelta?.removed.includes('turns')
      )
        throw new Error('Sync turn baseline is missing or ambiguous')
      const byId = new Map(before.turns?.map((turn) => [turn.id, turn]))
      for (const update of change.turns.changes) {
        const last = byId.get(update.id)
        if (update.fieldDelta && (!last || update.fields))
          throw new Error('Sync turn baseline is missing or ambiguous')
        if (!last && !change.turns.order) throw new Error('Sync turn order is missing')
        const turn =
          update.fieldDelta && last
            ? patchFields(last, update.fieldDelta, assertTurn)
            : update.fields
        if (!turn || turn.id !== update.id) throw new Error('Sync turn identity does not match')
        byId.set(update.id, turn)
      }
      const ids = change.turns.order ?? before.turns?.map((turn) => turn.id) ?? []
      if (new Set(ids).size !== ids.length) throw new Error('Sync turn order has duplicate IDs')
      turns = ids.map((id) => {
        const turn = byId.get(id)
        if (!turn) throw new Error('Sync turn baseline is missing')
        return turn
      })
    }
    let ordered = before?.messages ?? []
    if (change.messages) {
      const messages = new Map(ordered.map((message) => [message.id, message]))
      for (const message of change.messages.changes) {
        const id = 'fields' in message ? message.fields.id : message.id
        const old = messages.get(id)
        if (!('fields' in message) && !old) throw new Error('Sync message baseline is missing')
        if (typeof message.text !== 'string' && (!old || old.text.length !== message.text.length))
          throw new Error('Sync text baseline does not match')
        const text =
          typeof message.text === 'string' ? message.text : (old?.text ?? '') + message.text.append
        messages.set(id, 'fields' in message ? { ...message.fields, text } : { ...old!, text })
      }
      const getMessage = (id: string) => {
        const message = messages.get(id)
        if (!message) throw new Error('Sync message baseline is missing')
        return message
      }
      ordered = change.messages.order
        ? change.messages.order.map(getMessage)
        : ordered.map((message) => getMessage(message.id))
    }
    tasks.set(change.id, {
      ...fields,
      ...(turns ? { turns } : {}),
      ...(files ? { files } : {}),
      ...(change.updatedAt !== undefined ? { updatedAt: change.updatedAt ?? undefined } : {}),
      messages: ordered,
    })
  }
  const workspace: Workspace = {
    ...(delta.workspace.metadata ?? previous.workspace),
    agents: delta.workspace.agentsDelta
      ? applyKeyedCollection(
          previous.workspace.agents,
          delta.workspace.agentsDelta,
          agentsKeyed.assertItem,
          'agents',
        )
      : (delta.workspace.agents ?? previous.workspace.agents),
    repositories: delta.workspace.repositoriesDelta
      ? applyKeyedCollection(
          previous.workspace.repositories,
          delta.workspace.repositoriesDelta,
          repositoriesKeyed.assertItem,
          'repositories',
        )
      : (delta.workspace.repositories ?? previous.workspace.repositories),
    automations: delta.workspace.automationsDelta
      ? applyKeyedCollection(
          previous.workspace.automations,
          delta.workspace.automationsDelta,
          automationsKeyed.assertItem,
          'automations',
        )
      : (delta.workspace.automations ?? previous.workspace.automations),
    tasks:
      delta.workspace.tasks?.order?.map((id) => {
        const task = tasks.get(id)
        if (!task) throw new Error('Sync task baseline is missing')
        return task
      }) ??
      (delta.workspace.tasks
        ? previous.workspace.tasks.map((task) => tasks.get(task.id)!)
        : previous.workspace.tasks),
  }
  return {
    ...state,
    revision,
    workspace,
  }
}

type ActivityEvent = Schema.Schema.Type<typeof activityEventSchema>
export function activityDelta(
  previous: ActivityEvent[],
  next: ActivityEvent[],
): Schema.Schema.Type<typeof activityDeltaSchema> {
  const old = new Map(previous.map((event) => [event.id, event]))
  const changes: Schema.Schema.Type<typeof activityDeltaSchema>['changes'] = []
  for (const event of next) {
    const before = old.get(event.id)
    const { payload, ...fields } = event
    const { payload: oldPayload, ...oldFields } = before ?? { payload: '' }
    if (before && payload === oldPayload && equal(fields, oldFields)) continue
    let update: (typeof changes)[number]['payload'] = payload
    if (before && payload !== oldPayload) {
      let offset = 0,
        suffix = 0
      while (
        offset < Math.min(payload.length, oldPayload.length) &&
        payload[offset] === oldPayload[offset]
      )
        offset++
      while (
        suffix < Math.min(payload.length, oldPayload.length) - offset &&
        payload[payload.length - 1 - suffix] === oldPayload[oldPayload.length - 1 - suffix]
      )
        suffix++
      const insert = payload.slice(offset, payload.length - suffix)
      if (insert.length + 80 < payload.length)
        update = {
          length: oldPayload.length,
          offset,
          remove: oldPayload.length - offset - suffix,
          insert,
        }
    }
    changes.push({ fields, payload: update })
  }
  return {
    ...(!equal(
      previous.map((event) => event.id),
      next.map((event) => event.id),
    )
      ? { order: next.map((event) => event.id) }
      : {}),
    changes,
  }
}
export function applyActivityDelta(
  previous: ActivityEvent[],
  delta: Schema.Schema.Type<typeof activityDeltaSchema>,
  scope: string,
): ActivityEvent[] {
  const events = new Map(previous.map((event) => [event.id, event]))
  for (const change of delta.changes) {
    const old = events.get(change.fields.id)?.payload
    const patch = change.payload
    if (
      typeof patch !== 'string' &&
      (old === undefined || old.length !== patch.length || patch.offset + patch.remove > old.length)
    )
      throw new Error('Activity payload baseline does not match')
    const payload =
      typeof patch === 'string'
        ? patch
        : old!.slice(0, patch.offset) + patch.insert + old!.slice(patch.offset + patch.remove)
    events.set(change.fields.id, { ...change.fields, payload })
  }
  return (delta.order ?? previous.map((event) => event.id)).map((id) => {
    const event = events.get(id)
    if (!event || event.scope !== scope) throw new Error('Activity baseline is missing')
    return event
  })
}
