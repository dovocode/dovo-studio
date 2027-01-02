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
const questionsKeyed = {
  ...keyedDeltaSchemas(pendingQuestionSchema),
  // Older decoders accept a replacement record but reject unknown keys in `removed`.
  replaceOnRemoval: ['graceEndsAt', 'directorAnswering'],
}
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
  const fields: Record<string, unknown> = { ...previous, ...delta.values }
  for (let index = 0; index < delta.removed.length; index++) {
    delete fields[delta.removed[index]!]
  }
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
const snapshotStateFieldsRawSchema = snapshotSchema.mapFields(Struct.omit(['workspace']))
export type SnapshotStateFields = Schema.Schema.Type<typeof snapshotStateFieldsRawSchema>
const snapshotStateFieldsSchema: Schema.Codec<SnapshotStateFields, unknown> =
  snapshotStateFieldsRawSchema

const taskFieldsWithoutMessagesRawSchema = taskSchema.mapFields(Struct.omit(['messages']))
export type TaskFieldsWithoutMessages = Schema.Schema.Type<
  typeof taskFieldsWithoutMessagesRawSchema
>
const taskFieldsWithoutMessagesSchema: Schema.Codec<TaskFieldsWithoutMessages, unknown> =
  taskFieldsWithoutMessagesRawSchema

const snapshotDeltaRawSchema = mutableStruct({
  revision: Schema.optional(snapshotSchema.fields.revision),
  state: Schema.optional(snapshotStateFieldsSchema),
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
            fields: Schema.optional(taskFieldsWithoutMessagesSchema),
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
const hasValues = (fields: object) => Object.values(fields).some((value) => value !== undefined)
/** While a thread that is not open streams text, a client receives only its new activity time. */
export function changesOnlyBackgroundActivityTimes(
  delta: SnapshotDelta,
  openTasks: Pick<ReadonlySet<string>, 'has'>,
) {
  const { revision: _revision, workspace, ...state } = delta
  const { tasks, ...otherWorkspace } = workspace
  return (
    !!tasks &&
    !tasks.order &&
    !hasValues(state) &&
    !hasValues(otherWorkspace) &&
    tasks.changes.every(
      ({ id, updatedAt: _updatedAt, ...fields }) => !openTasks.has(id) && !hasValues(fields),
    )
  )
}
const cursor = {
  epoch: Schema.String,
  sequence: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
}
const orderCount = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)
/** New IDs, and `[start, count]` runs which repeat a part of the previous order. */
const orderRunsSchema = mutableArray(
  Schema.Union([Schema.String, Schema.Tuple([orderCount, orderCount])]),
)
type OrderRuns = Schema.Schema.Type<typeof orderRunsSchema>
function orderRuns(previous: readonly { id: string }[], next: readonly { id: string }[]) {
  const positions = new Map(previous.map((item, index) => [item.id, index]))
  const runs: Array<string | { start: number; count: number }> = []
  for (const { id } of next) {
    const position = positions.get(id)
    const last = runs.at(-1)
    if (position === undefined) runs.push(id)
    else if (typeof last === 'object' && last.start + last.count === position) last.count++
    else runs.push({ start: position, count: 1 })
  }
  return runs.map((run): OrderRuns[number] =>
    typeof run === 'string' ? run : [run.start, run.count],
  )
}
function expandOrder(previous: readonly { id: string }[], runs: OrderRuns): string[] {
  return runs.flatMap((run) => {
    if (typeof run === 'string') return [run]
    const [start, count] = run
    if (start + count > previous.length) throw new Error('Sync order baseline does not match')
    return previous.slice(start, start + count).map((item) => item.id)
  })
}
export const activityDeltaSchema = mutableStruct({
  order: Schema.optional(orderRunsSchema),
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
    /** Omitted for `threadDeltas` clients. The hash does not compress. */
    tag: Schema.optional(Schema.String),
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
    cursor: Schema.optional(Schema.String),
    order,
    events: activitySchema.fields.events,
  }),
  mutableStruct({
    type: Schema.Literal('activity-delta'),
    scope: Schema.String,
    /** The list this delta changes. It can be a list from an earlier visit or connection. */
    base: Schema.optional(Schema.String),
    cursor: Schema.optional(Schema.String),
    delta: activityDeltaSchema,
  }),
  mutableStruct({ type: Schema.Literal('heartbeat'), ...cursor }),
  mutableStruct({ type: Schema.Literal('progress'), phase: Schema.Literal('building') }),
])
export type SyncFrame = Schema.Schema.Type<typeof syncFrameRawSchema>
export const syncFrameSchema: Schema.Codec<SyncFrame, unknown> = syncFrameRawSchema
const activityCursors = Schema.optional(
  mutableArray(Schema.String.pipe(Schema.check(Schema.isMaxLength(64)))).pipe(
    Schema.check(Schema.isMaxLength(8)),
  ),
)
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
    /** Activity lists the client still holds for the scopes it starts to watch. */
    activityCursors,
  }),
])
export const syncTicketRequestSchema = mutableStruct({
  activityCursors,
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
  /** Frames can arrive deflated in binary messages when the socket has no compression. */
  deflateFrames: Schema.optional(Schema.Literal(true)),
  /** Deltas omit the snapshot tag, and activity lists resume from a cursor. */
  threadDeltas: Schema.optional(Schema.Literal(true)),
})
function equalIdOrder(a: readonly { id: string }[] | undefined, b: readonly { id: string }[]) {
  if (!a || a.length !== b.length) return false
  for (let index = 0; index < a.length; index++) if (a[index]!.id !== b[index]!.id) return false
  return true
}
function equalPathOrder(a: readonly { path: string }[], b: readonly { path: string }[]) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index++) if (a[index]!.path !== b[index]!.path) return false
  return true
}
function equalValue(a: unknown, b: unknown, depth: number): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (depth > 8) return JSON.stringify(a) === JSON.stringify(b)
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) {
      const av = a[index]
      const bv = b[index]
      if (av === bv) continue
      if (av === undefined || bv === undefined) return JSON.stringify(a) === JSON.stringify(b)
      if (!equalValue(av, bv, depth + 1)) return false
    }
    return true
  }
  if (Array.isArray(b)) return false
  if (
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.getPrototypeOf(b) !== Object.prototype
  )
    return JSON.stringify(a) === JSON.stringify(b)
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  let countA = 0
  for (const key in aRec) {
    if (!Object.hasOwn(aRec, key)) continue
    const val = aRec[key]
    if (val === undefined) continue
    countA++
    const other = bRec[key]
    if (val === other) continue
    if (!Object.hasOwn(bRec, key) || !equalValue(val, other, depth + 1)) return false
  }
  let countB = 0
  for (const key in bRec) {
    if (!Object.hasOwn(bRec, key)) continue
    if (bRec[key] !== undefined) countB++
  }
  return countA === countB
}
const equal = (a: unknown, b: unknown) => equalValue(a, b, 0)
// Streaming replaces a task, but usually shares its files, turns and other large fields.
// Compare those references before serializing any changed field. Undefined and missing
// properties are equivalent on the wire, just as they are with JSON.stringify.
function equalFields(a: object, b: object) {
  if (a === b) return true
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  let countA = 0
  for (const key in aRec) {
    if (!Object.hasOwn(aRec, key)) continue
    const value = aRec[key]
    if (value === undefined) continue
    countA++
    if (!Object.hasOwn(bRec, key) || !equalValue(value, bRec[key], 0)) return false
  }
  let countB = 0
  for (const key in bRec) {
    if (!Object.hasOwn(bRec, key)) continue
    if (bRec[key] !== undefined) countB++
  }
  return countA === countB
}
function equalFieldsExcept(a: object, b: object, skipKey: string) {
  if (a === b) return true
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  let countA = 0
  for (const key in aRec) {
    if (key === skipKey || !Object.hasOwn(aRec, key)) continue
    const value = aRec[key]
    if (value === undefined) continue
    countA++
    if (!Object.hasOwn(bRec, key) || !equalValue(value, bRec[key], 0)) return false
  }
  let countB = 0
  for (const key in bRec) {
    if (key === skipKey || !Object.hasOwn(bRec, key)) continue
    if (bRec[key] !== undefined) countB++
  }
  return countA === countB
}
function equalTaskMetadata(
  a: Task,
  b: Task,
  compact: boolean,
  incremental: boolean,
  fileUpdates: boolean,
) {
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  let countA = 0
  for (const key in aRec) {
    if (
      key === 'messages' ||
      (fileUpdates && key === 'files') ||
      (compact && key === 'updatedAt') ||
      (incremental && key === 'turns') ||
      !Object.hasOwn(aRec, key)
    )
      continue
    const value = aRec[key]
    if (value === undefined) continue
    countA++
    if (!Object.hasOwn(bRec, key) || !equalValue(value, bRec[key], 0)) return false
  }
  let countB = 0
  for (const key in bRec) {
    if (
      key === 'messages' ||
      (fileUpdates && key === 'files') ||
      (compact && key === 'updatedAt') ||
      (incremental && key === 'turns') ||
      !Object.hasOwn(bRec, key)
    )
      continue
    if (bRec[key] !== undefined) countB++
  }
  return countA === countB
}
function equalWorkspaceMetadata(a: Workspace, b: Workspace) {
  if (a === b) return true
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  let countA = 0
  for (const key in aRec) {
    if (
      key === 'tasks' ||
      key === 'agents' ||
      key === 'repositories' ||
      key === 'automations' ||
      !Object.hasOwn(aRec, key)
    )
      continue
    const value = aRec[key]
    if (value === undefined) continue
    countA++
    if (!Object.hasOwn(bRec, key) || !equalValue(value, bRec[key], 0)) return false
  }
  let countB = 0
  for (const key in bRec) {
    if (
      key === 'tasks' ||
      key === 'agents' ||
      key === 'repositories' ||
      key === 'automations' ||
      !Object.hasOwn(bRec, key)
    )
      continue
    if (bRec[key] !== undefined) countB++
  }
  return countA === countB
}
function changedFields(previous: object, next: object, skipKeys?: ReadonlySet<string>) {
  const values: Record<string, unknown> = {}
  const removed: string[] = []
  const prevRec = previous as Record<string, unknown>
  const nextRec = next as Record<string, unknown>
  for (const key in nextRec) {
    if (!Object.hasOwn(nextRec, key) || skipKeys?.has(key)) continue
    const value = nextRec[key]
    if (value !== undefined && value !== prevRec[key] && !equalValue(value, prevRec[key], 0))
      values[key] = value
  }
  for (const key in prevRec) {
    if (!Object.hasOwn(prevRec, key) || skipKeys?.has(key)) continue
    if (prevRec[key] !== undefined && nextRec[key] === undefined) removed.push(key)
  }
  return { values, removed }
}
const stateMetadata = ({ revision: _revision, ...metadata }: Omit<RuntimeSnapshot, 'workspace'>) =>
  metadata
const stateSkipKeys = new Set(['workspace', 'revision'])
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
  const orderChanged = !equalIdOrder(previous, next)
  if (!orderChanged && !changes.length) return undefined
  return { ...(orderChanged ? { order: next.map((turn) => turn.id) } : {}), changes }
}
function fileDelta(previous: Task['files'], next: Task['files']) {
  if (previous === next) return undefined
  const orderChanged = !equalPathOrder(previous, next)
  const old = orderChanged ? new Map(previous.map((file) => [file.path, file])) : undefined
  const changes: Schema.Schema.Type<typeof filesDeltaSchema>['changes'] = []
  for (let index = 0; index < next.length; index++) {
    const file = next[index]!
    const before = orderChanged ? old!.get(file.path) : previous[index]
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
  if (!orderChanged && !changes.length) return undefined
  return { ...(orderChanged ? { order: next.map((file) => file.path) } : {}), changes }
}
type KeyedDeltaSpec<T extends { id: string }, FD, D> = {
  fieldDeltaSchema: Schema.Codec<FD, unknown>
  deltaSchema: Schema.Codec<D, unknown>
  replaceOnRemoval?: readonly string[]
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
function hasUniquePaths<T extends { path: string }>(items: readonly T[]) {
  if (items.length <= 1) return true
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.path)) return false
    seen.add(item.path)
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
  const orderChanged = !equalIdOrder(previous, next)
  const old = orderChanged ? new Map(previous.map((item) => [item.id, item])) : undefined
  const changes: Array<{ id: string; fields?: T; fieldDelta?: FD }> = []
  for (let index = 0; index < next.length; index++) {
    const item = next[index]!
    const before = orderChanged ? old!.get(item.id) : previous[index]
    if (before && (before === item || equalFields(before, item))) continue
    const patch = before && changedFields(before, item)
    changes.push({
      id: item.id,
      ...(patch && !spec.replaceOnRemoval?.some((key) => patch.removed.includes(key))
        ? { fieldDelta: decode(spec.fieldDeltaSchema, patch) }
        : { fields: item }),
    })
  }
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
  const { workspace } = next
  const { tasks, agents, repositories, automations } = workspace
  const taskOrderChanged = !equalIdOrder(previous.workspace.tasks, tasks)
  const old = taskOrderChanged
    ? new Map(previous.workspace.tasks.map((task) => [task.id, task]))
    : undefined
  const changes: NonNullable<SnapshotDelta['workspace']['tasks']>['changes'] = []
  for (let index = 0; index < tasks.length; index++) {
    const task = tasks[index]!
    const before = taskOrderChanged ? old!.get(task.id) : previous.workspace.tasks[index]
    if (before === task) continue
    const { messages } = task
    const oldMessages = before?.messages ?? []
    // Releasing a worker must never send a v1 client an unknown 'directorClaim' removal.
    const patchTask = fieldUpdates && !(before?.directorClaim && !task.directorClaim)
    // Old snapshots with duplicate paths retain their atomic representation. A path-based
    // patch must never merge two entries or silently drop their order.
    const patchFiles = !!(
      fileUpdates &&
      patchTask &&
      before &&
      (before.files === task.files || (hasUniquePaths(before.files) && hasUniquePaths(task.files)))
    )
    const files = patchFiles && before ? fileDelta(before.files, task.files) : undefined
    const turns =
      incremental && patchTask && before && task.turns !== undefined
        ? turnDelta(before.turns, task.turns)
        : undefined
    const fieldsChanged =
      !before ||
      !!turns ||
      !!files ||
      (incremental && before.turns !== undefined && task.turns === undefined) ||
      !equalTaskMetadata(task, before, compact, incremental && patchTask, patchFiles)
    const updatedAtChanged =
      compact && before && !fieldsChanged && task.updatedAt !== before.updatedAt
    const messageChanges: Schema.Schema.Type<typeof messagesSchema>['changes'] = []
    let messageOrderChanged = false
    if (messages !== oldMessages) {
      messageOrderChanged = !equalIdOrder(oldMessages, messages)
      const oldById = messageOrderChanged
        ? new Map(oldMessages.map((message) => [message.id, message]))
        : undefined
      for (let msgIndex = 0; msgIndex < messages.length; msgIndex++) {
        const message = messages[msgIndex]!
        const last = messageOrderChanged ? oldById!.get(message.id) : oldMessages[msgIndex]
        if (last === message) continue
        const sameFields = !!last && equalFieldsExcept(message, last, 'text')
        if (last && message.text === last.text && sameFields) continue
        const textPatch =
          last && message.text.startsWith(last.text)
            ? { length: last.text.length, append: message.text.slice(last.text.length) }
            : message.text
        if (collectionUpdates && sameFields) {
          messageChanges.push({ id: message.id, text: textPatch })
        } else {
          const { text: _text, ...messageFields } = message
          messageChanges.push({ fields: messageFields, text: textPatch })
        }
      }
    }
    const messagesChanged = messageChanges.length > 0 || messageOrderChanged
    const fieldDelta =
      fieldsChanged && patchTask && before
        ? (() => {
            const values: Record<string, unknown> = {}
            const removed: string[] = []
            const fieldsRec = task as Record<string, unknown>
            const oldRec = before as Record<string, unknown>
            for (const key in fieldsRec) {
              if (
                key === 'id' ||
                key === 'messages' ||
                (key === 'turns' && turns) ||
                (key === 'files' && patchFiles) ||
                !Object.hasOwn(fieldsRec, key)
              )
                continue
              const value = fieldsRec[key]
              if (value !== undefined && !equalValue(value, oldRec[key], 0)) values[key] = value
            }
            for (const key in oldRec) {
              if (key === 'id' || key === 'messages' || !Object.hasOwn(oldRec, key)) continue
              if (oldRec[key] !== undefined && fieldsRec[key] === undefined) removed.push(key)
            }
            return decode(taskFieldDeltaSchema, { values, removed })
          })()
        : undefined
    if (fieldsChanged || messagesChanged || updatedAtChanged) {
      let fieldsPayload: Omit<Task, 'messages'> | undefined
      if (!fieldDelta && fieldsChanged) {
        const { messages: _messages, ...rest } = task
        fieldsPayload = rest
      }
      changes.push({
        id: task.id,
        ...(updatedAtChanged ? { updatedAt: task.updatedAt ?? null } : {}),
        ...(fieldDelta
          ? Object.keys(fieldDelta.values).length || fieldDelta.removed.length
            ? { fieldDelta }
            : {}
          : fieldsPayload
            ? { fields: fieldsPayload }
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
  }
  const { workspace: previousWorkspace } = previous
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
  const stateCollections: Record<string, unknown> = {}
  const patchedStateKeys = new Set<string>()
  // A v1 client can read a replacement snapshot state when a Director capability disappears.
  const patchState =
    incremental &&
    !(previous.directorV2Supported && !next.directorV2Supported) &&
    !(previous.directorTakeoverSupported && !next.directorTakeoverSupported)
  if (patchState && collectionUpdates) {
    for (const key of stateCollectionKeys) {
      const prevItems = Reflect.get(previous, key) as readonly { id: string }[] | undefined
      const nextItems = Reflect.get(next, key) as readonly { id: string }[] | undefined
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
  let fullState: Omit<RuntimeSnapshot, 'workspace'> | undefined
  if (patchState) {
    const rawDelta = changedFields(previous, next, stateSkipKeys)
    if (hasStateCollections) {
      for (const key of patchedStateKeys) delete rawDelta.values[key]
      rawDelta.removed = rawDelta.removed.filter((key) => !patchedStateKeys.has(key))
    }
    if (Object.keys(rawDelta.values).length || rawDelta.removed.length)
      stateDelta = decode(stateFieldDeltaSchema, rawDelta)
  } else {
    const { workspace: _nextWs, ...state } = next
    const { workspace: _prevWs, ...oldState } = previous
    if (!compact || !equalFields(stateMetadata(state), stateMetadata(oldState))) fullState = state
  }
  const includeWorkspaceMetadata = !compact || !equalWorkspaceMetadata(workspace, previousWorkspace)
  let metadataPayload:
    | Omit<Workspace, 'tasks' | 'agents' | 'repositories' | 'automations'>
    | undefined
  if (includeWorkspaceMetadata) {
    const { tasks: _t, agents: _a, repositories: _r, automations: _au, ...metadata } = workspace
    metadataPayload = metadata
  }
  return {
    ...(patchState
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
      : fullState
        ? { state: fullState }
        : {}),
    ...((compact || incremental) && next.revision !== previous.revision
      ? { revision: next.revision }
      : {}),
    workspace: {
      ...(metadataPayload ? { metadata: metadataPayload } : {}),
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
  const taskDelta = delta.workspace.tasks
  const prevTasks = previous.workspace.tasks
  const useFastTasks = !!taskDelta && !taskDelta.order && taskDelta.changes.length <= 4
  let nextTasksList: Task[] | undefined = useFastTasks ? prevTasks.slice() : undefined
  const tasks =
    taskDelta && !useFastTasks ? new Map(prevTasks.map((task) => [task.id, task])) : undefined
  for (const change of taskDelta?.changes ?? []) {
    let fastTaskIndex = -1
    let before: Task | undefined
    if (useFastTasks) {
      for (let idx = 0; idx < nextTasksList!.length; idx++) {
        if (nextTasksList![idx]!.id === change.id) {
          fastTaskIndex = idx
          before = nextTasksList![idx]
          break
        }
      }
    } else {
      before = tasks!.get(change.id)
    }
    if (!before && !taskDelta?.order) throw new Error('Sync task baseline is missing')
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
      if (!change.messages.order && change.messages.changes.length === 1) {
        const message = change.messages.changes[0]!
        const id = 'fields' in message ? message.fields.id : message.id
        let msgIdx = -1
        for (let idx = ordered.length - 1; idx >= 0; idx--) {
          if (ordered[idx]!.id === id) {
            msgIdx = idx
            break
          }
        }
        const old = msgIdx >= 0 ? ordered[msgIdx] : undefined
        if (!old) throw new Error('Sync message baseline is missing')
        if (typeof message.text !== 'string' && (!old || old.text.length !== message.text.length))
          throw new Error('Sync text baseline does not match')
        const text =
          typeof message.text === 'string' ? message.text : (old?.text ?? '') + message.text.append
        if (msgIdx >= 0) {
          const nextOrdered = ordered.slice()
          nextOrdered[msgIdx] =
            'fields' in message ? { ...message.fields, text } : { ...old!, text }
          ordered = nextOrdered
        }
      } else {
        const messages = new Map(ordered.map((message) => [message.id, message]))
        for (const message of change.messages.changes) {
          const id = 'fields' in message ? message.fields.id : message.id
          const old = messages.get(id)
          if (!old && !change.messages.order) throw new Error('Sync message baseline is missing')
          if (!('fields' in message) && !old) throw new Error('Sync message baseline is missing')
          if (typeof message.text !== 'string' && (!old || old.text.length !== message.text.length))
            throw new Error('Sync text baseline does not match')
          const text =
            typeof message.text === 'string'
              ? message.text
              : (old?.text ?? '') + message.text.append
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
    }
    const updatedTask: Task = {
      ...fields,
      ...(turns ? { turns } : {}),
      ...(files ? { files } : {}),
      ...(change.updatedAt !== undefined ? { updatedAt: change.updatedAt ?? undefined } : {}),
      messages: ordered,
    }
    if (useFastTasks) {
      if (fastTaskIndex >= 0) nextTasksList![fastTaskIndex] = updatedTask
    } else {
      tasks!.set(change.id, updatedTask)
    }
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
      taskDelta?.order?.map((id) => {
        const task = tasks!.get(id)
        if (!task) throw new Error('Sync task baseline is missing')
        return task
      }) ??
      (useFastTasks
        ? nextTasksList!
        : taskDelta
          ? prevTasks.map((task) => tasks!.get(task.id)!)
          : prevTasks),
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
  compactOrder = false,
): Schema.Schema.Type<typeof activityDeltaSchema> {
  const orderChanged = !equalIdOrder(previous, next)
  const old = orderChanged ? new Map(previous.map((event) => [event.id, event])) : undefined
  const changes: Schema.Schema.Type<typeof activityDeltaSchema>['changes'] = []
  for (let index = 0; index < next.length; index++) {
    const event = next[index]!
    const before = orderChanged ? old!.get(event.id) : previous[index]
    if (before === event) continue
    if (before && event.payload === before.payload && equalFieldsExcept(event, before, 'payload'))
      continue
    const { payload, ...fields } = event
    const oldPayload = before?.payload ?? ''
    let update: (typeof changes)[number]['payload'] = payload
    if (before && payload !== oldPayload) {
      const minLen = Math.min(payload.length, oldPayload.length)
      let offset = 0
      let suffix = 0
      while (offset < minLen && payload.charCodeAt(offset) === oldPayload.charCodeAt(offset))
        offset++
      const maxSuffix = minLen - offset
      const payloadEnd = payload.length - 1
      const oldEnd = oldPayload.length - 1
      while (
        suffix < maxSuffix &&
        payload.charCodeAt(payloadEnd - suffix) === oldPayload.charCodeAt(oldEnd - suffix)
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
    ...(orderChanged
      ? { order: compactOrder ? orderRuns(previous, next) : next.map((event) => event.id) }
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
  const order = delta.order ? expandOrder(previous, delta.order) : previous.map((event) => event.id)
  return order.map((id) => {
    const event = events.get(id)
    if (!event || event.scope !== scope) throw new Error('Activity baseline is missing')
    return event
  })
}
