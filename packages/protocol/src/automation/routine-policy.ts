import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct, refine } from '../shared/schema.js'
const positive = Schema.Number.pipe(
  Schema.check(Schema.isFinite()),
  Schema.check(Schema.isGreaterThan(0)),
)
export const routinePolicySchema = refine(
  mutableStruct({
    isolateNodeRegression: Schema.optional(Schema.Boolean),
    prepareFailureDraft: Schema.optional(Schema.Boolean),
    startupRetry: Schema.optional(Schema.Boolean),
    concurrencyLimit: Schema.optional(positive.pipe(Schema.check(Schema.isInt()))),
    concurrencyPool: Schema.optional(
      maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 120),
    ),
    matter: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
    minutes: Schema.optional(maxValue(positive, 1440)),
    tokens: Schema.optional(maxValue(positive.pipe(Schema.check(Schema.isInt())), 100000000)),
    costUsd: Schema.optional(maxValue(positive, 10000)),
    quietHours: Schema.optional(
      mutableStruct({
        start: Schema.String.pipe(Schema.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/))),
        end: Schema.String.pipe(Schema.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/))),
        timezone: maxValue(minValue(Schema.String, 1), 100),
      }),
    ),
    /** Opt-in worker session reuse between runs until compaction or manual reset. */
    sessionReuse: Schema.optional(Schema.Literals(['fresh', 'reuse-until-compact'])),
  }),
  (policy) => policy.concurrencyPool === undefined || policy.concurrencyLimit !== undefined,
  'A shared pool needs a concurrent run limit.',
)
export const routineJsonPointerSchema = maxValue(Schema.String, 1000).pipe(
  Schema.check(Schema.isPattern(/^(?:\/(?:[^~]|~[01])*)*$/)),
)
export const routineMonitorSchema = mutableStruct({
  url: maxValue(Schema.String, 2000),
  mcp: Schema.optional(
    mutableStruct({
      server: maxValue(minValue(Schema.String, 1), 80),
      uri: maxValue(minValue(Schema.String, 1), 2000),
    }),
  ),
  /** RFC 6901 pointer. Absent compares the complete response bytes. */
  jsonPointer: Schema.optional(routineJsonPointerSchema),
  /** Optional local shell precheck command: exit 0 invokes model; non-zero skips with 0 tokens. */
  precheck: Schema.optional(
    mutableStruct({
      command: maxValue(minValue(Schema.String, 1), 2000),
      cwd: Schema.optional(maxValue(Schema.String, 1000)),
      timeoutSeconds: Schema.optional(
        Schema.Int.pipe(
          Schema.check(Schema.isGreaterThanOrEqualTo(1)),
          Schema.check(Schema.isLessThanOrEqualTo(60)),
        ),
      ),
      invertExitCode: Schema.optional(Schema.Boolean),
    }),
  ),
})
export type RoutinePolicy = typeof routinePolicySchema.Type
/** Equal start and end means no quiet interval. Local wall time supports overnight ranges and DST. */
export function routineQuietNow(quiet: RoutinePolicy['quietHours'], now = Date.now()) {
  if (!quiet || quiet.start === quiet.end) return false
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: quiet.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const time = `${parts.find((p) => p.type === 'hour')?.value}:${parts.find((p) => p.type === 'minute')?.value}`
  return quiet.start < quiet.end
    ? time >= quiet.start && time < quiet.end
    : time >= quiet.start || time < quiet.end
}
export function routineMonitorUrl(value: string) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash)
    throw new Error('Use an HTTP or HTTPS source URL without credentials or a fragment.')
  return url
}

export function routineOptionFields(flow: {
  policy?: RoutinePolicy
  monitor?: typeof routineMonitorSchema.Type
}) {
  return {
    isolateNodeRegression: flow.policy?.isolateNodeRegression ? 'yes' : 'no',
    prepareFailureDraft: flow.policy?.prepareFailureDraft ? 'yes' : 'no',
    startupRetry: flow.policy?.startupRetry ? 'yes' : 'no',
    sessionReuse: flow.policy?.sessionReuse ?? 'fresh',
    concurrencyLimit: flow.policy?.concurrencyLimit?.toString() ?? '',
    concurrencyPool: flow.policy?.concurrencyPool ?? '',
    matter: flow.policy?.matter ?? '',
    minutes: flow.policy?.minutes?.toString() ?? '',
    tokens: flow.policy?.tokens?.toString() ?? '',
    costUsd: flow.policy?.costUsd?.toString() ?? '',
    url: flow.monitor?.url ?? '',
    jsonPointer: flow.monitor?.jsonPointer ?? '',
    mcpServer: flow.monitor?.mcp?.server ?? '',
    mcpUri: flow.monitor?.mcp?.uri ?? '',
    precheckCommand: flow.monitor?.precheck?.command ?? '',
    precheckInvert: flow.monitor?.precheck?.invertExitCode ? 'yes' : 'no',
    start: flow.policy?.quietHours?.start ?? '',
    end: flow.policy?.quietHours?.end ?? '',
    timezone:
      flow.policy?.quietHours?.timezone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      'UTC',
  }
}
export function parseRoutineOptions(fields: ReturnType<typeof routineOptionFields>) {
  if (!['yes', 'no'].includes(fields.startupRetry))
    throw new Error('Choose yes or no for provider startup retry.')
  if (fields.sessionReuse && !['fresh', 'reuse-until-compact'].includes(fields.sessionReuse))
    throw new Error('Choose fresh or reuse-until-compact for worker session reuse.')
  if (fields.precheckInvert && !['yes', 'no'].includes(fields.precheckInvert))
    throw new Error('Choose yes or no for inverting the precheck exit code.')
  const policy = Schema.decodeUnknownSync(routinePolicySchema)({
    ...(fields.isolateNodeRegression === 'yes' && fields.prepareFailureDraft === 'yes'
      ? { isolateNodeRegression: true }
      : {}),
    ...(fields.prepareFailureDraft === 'yes' ? { prepareFailureDraft: true } : {}),
    startupRetry: fields.startupRetry === 'yes',
    ...(fields.sessionReuse === 'reuse-until-compact'
      ? { sessionReuse: 'reuse-until-compact' as const }
      : {}),
    concurrencyLimit: fields.concurrencyLimit.trim() ? Number(fields.concurrencyLimit) : undefined,
    concurrencyPool: fields.concurrencyPool.trim() || undefined,
    matter: fields.matter.trim() || undefined,
    minutes: fields.minutes.trim() ? Number(fields.minutes) : undefined,
    tokens: fields.tokens.trim() ? Number(fields.tokens) : undefined,
    costUsd: fields.costUsd.trim() ? Number(fields.costUsd) : undefined,
    quietHours:
      fields.start || fields.end
        ? { start: fields.start, end: fields.end, timezone: fields.timezone }
        : undefined,
  })
  if (policy.quietHours) new Intl.DateTimeFormat('en', { timeZone: policy.quietHours.timezone })
  if ((fields.mcpServer.trim() || fields.mcpUri.trim()) && fields.url.trim())
    throw new Error('Choose one HTTP or MCP resource source.')
  const mcp =
    fields.mcpServer.trim() || fields.mcpUri.trim()
      ? { server: fields.mcpServer.trim(), uri: fields.mcpUri.trim() }
      : undefined
  const precheckCommand = (fields.precheckCommand ?? '').trim()
  const precheck = precheckCommand
    ? {
        command: precheckCommand,
        ...(fields.precheckInvert === 'yes' ? { invertExitCode: true } : {}),
      }
    : undefined
  if (fields.jsonPointer && !fields.url.trim() && !mcp)
    throw new Error('A JSON pointer needs a source URL.')
  const monitor =
    fields.url.trim() || mcp || precheck
      ? Schema.decodeUnknownSync(routineMonitorSchema)({
          url: fields.url.trim() ? routineMonitorUrl(fields.url.trim()).href : '',
          mcp,
          jsonPointer: fields.jsonPointer || undefined,
          ...(precheck ? { precheck } : {}),
        })
      : undefined
  return { policy, monitor }
}
export const routineOptionLabels = {
  isolateNodeRegression: 'Test source file reverts in offline Docker after a failure (Node)',
  prepareFailureDraft: 'Prepare a worktree draft after a failed step',
  startupRetry: 'Retry provider startup',
  sessionReuse: 'Worker session reuse',
  concurrencyLimit: 'Concurrent runs',
  concurrencyPool: 'Shared run pool (optional)',
  matter: 'Finding group (optional, shared across routines for this Bot)',
  url: 'Monitor source URL',
  jsonPointer: 'JSON pointer (optional, e.g. /release/version)',
  mcpServer: 'Monitor MCP server (resource reads only)',
  mcpUri: 'Monitor MCP resource URI',
  precheckCommand: 'Shell precheck command (exit 0 runs model)',
  precheckInvert: 'Invert precheck exit code',
  minutes: 'Time limit (minutes)',
  tokens: 'Token limit',
  costUsd: 'Estimated cost limit (USD)',
  start: 'Quiet hours start',
  end: 'Quiet hours end',
  timezone: 'Quiet hours time zone',
} as const
