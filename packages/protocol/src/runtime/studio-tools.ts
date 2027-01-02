import { questionAnswersSchema } from '../conversation/workflow/questions.js'
import { threadParentSchema } from '../tasks/thread-watches.js'
import { Schema } from 'effect'
import { mutableStruct, minValue, maxValue } from '../shared/schema.js'
import {
  automationSchema,
  executionSchema,
  taskHarnessSchema,
  taskModelSchema,
} from '../workspace.js'
import { routineSourceInputSchema } from '../automation/routine-provenance.js'
import { automationRunSubjectSchema } from '../automation/run-subject.js'
import {
  automationDryRunInputSchema,
  automationDryRunStopAtSchema,
} from '../automation/dry-run-input.js'

export const studioPeerAccessSetting = {
  label: 'Access paired computers',
  description:
    'Use saved connections from paired Studio clients. Turning this off revokes remote grants. UI control stays local.',
} as const

export const studioToolSettings = [
  {
    part: 'threads',
    key: 'enableStudioThreads',
    label: 'Threads',
    description: 'Create and manage threads, send prompts and inspect conversations.',
  },
  {
    part: 'automations',
    key: 'enableStudioAutomations',
    label: 'Automations',
    description: 'Create and edit workflows, configure triggers and inspect or control runs.',
  },
  {
    part: 'browsers',
    key: 'enableStudioBrowsers',
    label: 'Browsers',
    description:
      'Manage browser sessions and tabs, interact with pages and inspect browser errors.',
  },
  {
    part: 'ui',
    key: 'enableStudioUI',
    label: 'UI interaction',
    description:
      'Inspect and control desktop/web Studio on this machine through a loopback runtime connection. Native mobile uses Device Hub.',
  },
  {
    part: 'diagnostics',
    key: 'enableStudioDiagnostics',
    label: 'Diagnostics',
    description: 'Inspect runtime health, activity and failures.',
  },
] as const
export type StudioToolPart = (typeof studioToolSettings)[number]['part']
export type StudioTools = Record<StudioToolPart, boolean>
export const studioToolsSchema = mutableStruct({
  threads: Schema.Boolean,
  automations: Schema.Boolean,
  browsers: Schema.Boolean,
  ui: Schema.Boolean,
  diagnostics: Schema.Boolean,
})
export const noStudioTools = (): StudioTools => ({
  threads: false,
  automations: false,
  browsers: false,
  ui: false,
  diagnostics: false,
})
export function enabledStudioTools(
  preferences: Partial<Record<(typeof studioToolSettings)[number]['key'], boolean>>,
): StudioTools {
  return {
    threads: preferences.enableStudioThreads ?? false,
    automations: preferences.enableStudioAutomations ?? false,
    browsers: preferences.enableStudioBrowsers ?? false,
    ui: preferences.enableStudioUI ?? false,
    diagnostics: preferences.enableStudioDiagnostics ?? false,
  }
}
const id = maxValue(minValue(Schema.String, 1), 200)
const text = maxValue(Schema.String, 16000)
const timeout = Schema.optional(
  Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 60000 })),
  ),
)
const listLimit = Schema.optional(
  Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  ),
)
const readLimit = Schema.optional(
  Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
  ),
)
const page = Schema.optional(id)
// Reuse the harness schema in JSON Schema instead of duplicating it across create and switch_harness.
const threadHarness = taskHarnessSchema.annotate({ identifier: 'TaskHarness' })
export const studioThreadsCommandSchema = Schema.Union([
  mutableStruct({
    action: Schema.Literal('answer-child-question'),
    id,
    questionId: id,
    answers: Schema.optional(questionAnswersSchema),
  }),
  mutableStruct({
    action: Schema.Literal('list'),
    query: Schema.optional(text),
    before: page,
    repositoryId: Schema.optional(id),
    status: Schema.optional(
      Schema.Literals(['draft', 'running', 'review', 'done', 'failed', 'cancelled']),
    ),
    bot: Schema.optional(Schema.Boolean),
    archived: Schema.optional(Schema.Boolean),
    settled: Schema.optional(Schema.Boolean),
    limit: listLimit,
  }),
  mutableStruct({
    action: Schema.Literal('read'),
    id,
    before: page,
    detail: Schema.optional(Schema.Literals(['files', 'checkpoints', 'full'])),
    limit: readLimit,
  }),
  mutableStruct({
    action: Schema.Literal('message'),
    id,
    messageId: id,
    offset: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  mutableStruct({
    action: Schema.Literal('snapshot'),
    id,
    /** Older computers ignore this and return only the first 20,000 characters. */
    resultPage: Schema.optional(
      mutableStruct({
        offset: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
        maxChars: Schema.optional(
          Schema.Int.check(Schema.isBetween({ minimum: 256, maximum: 200000 })),
        ),
        resultRevision: Schema.optional(maxValue(Schema.String, 64)),
      }),
    ),
    /** Adds the last activity and its time. Older computers ignore this. */
    progress: Schema.optional(Schema.Literal(true)),
  }),
  mutableStruct({
    action: Schema.Literals([
      'watch',
      'unwatch',
      'stop',
      'archive',
      'unarchive',
      'settle',
      'unsettle',
      'detach',
    ]),
    id,
  }),
  mutableStruct({
    action: Schema.Literal('snapshots'),
    ids: Schema.Array(id).pipe(
      Schema.check(Schema.isMinLength(1)),
      Schema.check(Schema.isMaxLength(20)),
    ),
  }),
  mutableStruct({ action: Schema.Literal('watches') }),
  mutableStruct({ action: Schema.Literal('search'), query: text, id: Schema.optional(id) }),
  mutableStruct({
    action: Schema.Literal('create'),
    title: id,
    repositoryId: Schema.String,
    agentId: Schema.optional(Schema.String),
    harness: Schema.optional(threadHarness),
    agentOverrides: Schema.optional(taskModelSchema),
    execution: Schema.optional(executionSchema),
    prompt: Schema.optional(text),
    watch: Schema.optional(Schema.Boolean),
    requestId: Schema.optional(id),
    start: Schema.optional(Schema.Boolean),
    allowPermissionIncrease: Schema.optional(Schema.Boolean),
    worktreeIncludeChanges: Schema.optional(Schema.Boolean),
    spawnParent: Schema.optional(threadParentSchema),
    coordinationDepth: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
    ),
  }),
  mutableStruct({
    action: Schema.Literal('send'),
    id,
    text,
    messageId: id,
    allowPermissionIncrease: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literal('resume'),
    id,
    allowPermissionIncrease: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({ action: Schema.Literal('wait'), id, timeoutMs: timeout }),
  mutableStruct({ action: Schema.Literal('queue_read'), id }),
  mutableStruct({
    action: Schema.Literal('queue_add'),
    id,
    text,
    messageId: Schema.optional(id),
    allowPermissionIncrease: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literal('queue_edit'),
    id,
    messageId: id,
    text,
    expectedVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  mutableStruct({
    action: Schema.Literal('queue_remove'),
    id,
    messageId: id,
    expectedVersion: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
  mutableStruct({ action: Schema.Literals(['queue_pause', 'queue_resume']), id }),
  mutableStruct({
    action: Schema.Literal('schedule'),
    id,
    text: Schema.optional(text),
    runAt: Schema.optional(id),
    afterQuotaReset: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literal('start_after'),
    id,
    afterTaskId: id,
    text: Schema.optional(text),
  }),
  mutableStruct({
    action: Schema.Literal('steer'),
    id,
    text,
    messageId: Schema.optional(id),
  }),
  mutableStruct({
    action: Schema.Literal('fork'),
    id,
    title: Schema.optional(id),
    messageId: Schema.optional(id),
    prompt: Schema.optional(text),
    start: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literal('side_thread_create'),
    id,
    title: Schema.optional(id),
    prompt: text,
  }),
  mutableStruct({
    action: Schema.Literals(['side_thread_bring_back', 'side_thread_discard']),
    id,
  }),
  mutableStruct({
    action: Schema.Literal('handoff_prepare'),
    id,
    targetRuntimeId: id,
    targetRepositoryId: Schema.optional(id),
    summary: Schema.optional(text),
  }),
  mutableStruct({
    action: Schema.Literal('switch_harness'),
    id,
    agentId: Schema.optional(id),
    harness: Schema.optional(threadHarness),
  }),
  mutableStruct({
    action: Schema.Literal('revert_harness'),
    id,
    switchId: Schema.optional(id),
  }),
  mutableStruct({ action: Schema.Literal('triage_deck') }),
])
// Reuse the full definition in JSON Schema instead of advertising three copies.
const automationDefinition = automationSchema.annotate({ identifier: 'Automation' })
const mcpAutomationEvent = mutableStruct({
  subscriptionId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  offset: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  eventId: maxValue(minValue(Schema.String, 1), 1024),
})
export type McpAutomationEvent = typeof mcpAutomationEvent.Type
export const studioAutomationsCommandSchema = Schema.Union([
  mutableStruct({ action: Schema.Literal('list') }),
  mutableStruct({
    action: Schema.Literals([
      'read',
      'definition',
      'readRun',
      'cancel',
      'pause',
      'resume',
      'retry',
      'eventStatus',
    ]),
    id,
  }),
  mutableStruct({
    action: Schema.Literal('restore'),
    id,
    expected: automationDefinition,
    definition: automationDefinition,
    source: Schema.optional(routineSourceInputSchema),
  }),
  mutableStruct({
    action: Schema.Literals(['create', 'update', 'validate', 'dryRun']),
    automation: automationDefinition,
    source: Schema.optional(routineSourceInputSchema),
    /** dryRun only: sample trigger data and a simulated failure or rejection. */
    input: Schema.optional(automationDryRunInputSchema),
    stopAt: Schema.optional(automationDryRunStopAtSchema),
  }),
  mutableStruct({
    action: Schema.Literal('enable'),
    id,
    enabled: Schema.Boolean,
    source: Schema.optional(routineSourceInputSchema),
  }),
  mutableStruct({
    action: Schema.Literal('run'),
    id,
    requestId: id,
    subject: Schema.optional(automationRunSubjectSchema),
  }),
  mutableStruct({
    action: Schema.Literal('runs'),
    id,
    subject: Schema.optional(automationRunSubjectSchema),
  }),
  mutableStruct({ action: Schema.Literal('runsBySubject'), subject: automationRunSubjectSchema }),
  mutableStruct({
    action: Schema.Literals(['previewFromEvent', 'runFromEvent']),
    id,
    event: mcpAutomationEvent,
  }),
  mutableStruct({ action: Schema.Literal('wait'), id, timeoutMs: timeout }),
  mutableStruct({ action: Schema.Literal('draft'), prompt: text }),
  mutableStruct({ action: Schema.Literal('explain'), id }),
])
const selector = maxValue(minValue(Schema.String, 1), 4096)
const skinId = maxValue(minValue(Schema.String, 1), 64)
const skinEffects = Schema.Literals(['minimal', 'gentle', 'lively'])
const skinPayload = Schema.Union([
  Schema.Record(Schema.String, Schema.Unknown),
  maxValue(minValue(Schema.String, 1), 393216),
])
export const studioUICommandSchema = Schema.Union([
  mutableStruct({ action: Schema.Literal('list') }),
  mutableStruct({
    action: Schema.Literals(['snapshot', 'theme-read', 'skin-read']),
    sessionId: id,
  }),
  mutableStruct({
    action: Schema.Literal('theme-set'),
    sessionId: id,
    mode: Schema.optional(Schema.Literals(['dark', 'light', 'system'])),
    palette: Schema.optional(maxValue(minValue(Schema.String, 1), 100)),
  }),
  mutableStruct({
    action: Schema.Literal('skin-set'),
    sessionId: id,
    skin: Schema.optional(skinId),
    effects: Schema.optional(skinEffects),
    audio: Schema.optional(Schema.Boolean),
    audioVolume: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      ),
    ),
  }),
  mutableStruct({
    action: Schema.Literal('skin-save'),
    sessionId: id,
    skin: skinPayload,
    activate: Schema.optional(Schema.Boolean),
    effects: Schema.optional(skinEffects),
  }),
  mutableStruct({ action: Schema.Literal('skin-delete'), sessionId: id, skinId }),
  mutableStruct({ action: Schema.Literal('click'), sessionId: id, selector }),
  mutableStruct({ action: Schema.Literal('fill'), sessionId: id, selector, text }),
  mutableStruct({
    action: Schema.Literal('key'),
    sessionId: id,
    key: Schema.Literals([
      'Enter',
      'Escape',
      'Tab',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
    ]),
  }),
  mutableStruct({
    action: Schema.Literal('scroll'),
    sessionId: id,
    selector: Schema.optional(selector),
    deltaY: Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isBetween({ minimum: -4000, maximum: 4000 })),
    ),
  }),
])
export type StudioUICommand = Schema.Schema.Type<typeof studioUICommandSchema>
export const studioUIJobSchema = mutableStruct({ id, command: studioUICommandSchema })
export const studioUIPollSchema = mutableStruct({
  sessionId: id,
  label: maxValue(Schema.String, 200),
  result: Schema.optional(mutableStruct({ id, value: Schema.Unknown })),
})
export const studioUIPollResultSchema = mutableStruct({ job: Schema.NullOr(studioUIJobSchema) })
export const studioDiagnosticsCommandSchema = Schema.Union([
  mutableStruct({ action: Schema.Literal('health') }),
  mutableStruct({ action: Schema.Literal('desktop_readiness') }),
  mutableStruct({ action: Schema.Literal('wait_for_desktop_ready'), timeoutMs: timeout }),
  mutableStruct({
    action: Schema.Literal('activity'),
    scope: Schema.optional(id),
    before: page,
    toolsOnly: Schema.optional(Schema.Boolean),
    kind: Schema.optional(maxValue(minValue(Schema.String, 1), 64)),
    errorsOnly: Schema.optional(Schema.Boolean),
    limit: listLimit,
  }),
  mutableStruct({
    action: Schema.Literal('event'),
    id,
    scope: Schema.optional(id),
    offset: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
])
