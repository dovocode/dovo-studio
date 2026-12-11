import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'

/** #1: Zero-token pre-flight gate script configuration for scheduled routines/automations. */
export const gateScriptConfigSchema = mutableStruct({
  gateScript: Schema.String,
  gateTimeoutSeconds: Schema.optional(Schema.Number),
  stateFilePath: Schema.optional(Schema.String),
})
export type GateScriptConfig = Schema.Schema.Type<typeof gateScriptConfigSchema>

export const gateScriptResultSchema = mutableStruct({
  decision: Schema.Literals(['skip', 'run', 'error']),
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
  durationMs: Schema.Number,
  savedTokensEstimate: Schema.optional(Schema.Number),
  stateFile: Schema.optional(Schema.String),
})
export type GateScriptResult = Schema.Schema.Type<typeof gateScriptResultSchema>

/** Pure decision rule: exit 0 with empty trimmed stdout skips the LLM turn at zero tokens. */
export function evaluateGateScriptOutcome(input: {
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
  stateFile?: string
  estimatedTurnTokens?: number
}): GateScriptResult {
  const trimmedStdout = input.stdout.trim()
  if (input.exitCode === 0 && trimmedStdout.length === 0) {
    return {
      decision: 'skip',
      exitCode: 0,
      stdout: '',
      stderr: input.stderr.trim(),
      durationMs: Math.max(0, Math.round(input.durationMs)),
      savedTokensEstimate: input.estimatedTurnTokens ?? 4500,
      ...(input.stateFile ? { stateFile: input.stateFile } : {}),
    }
  }
  if (input.exitCode === 0) {
    return {
      decision: 'run',
      exitCode: 0,
      stdout: trimmedStdout,
      stderr: input.stderr.trim(),
      durationMs: Math.max(0, Math.round(input.durationMs)),
      ...(input.stateFile ? { stateFile: input.stateFile } : {}),
    }
  }
  return {
    decision: 'error',
    exitCode: input.exitCode,
    stdout: trimmedStdout,
    stderr: input.stderr.trim(),
    durationMs: Math.max(0, Math.round(input.durationMs)),
    ...(input.stateFile ? { stateFile: input.stateFile } : {}),
  }
}

/** #1b: Boundary browser/preview snapshot diffing against the prior snapshot for the same tab. */
export const snapshotDiffResultSchema = mutableStruct({
  tabId: Schema.String,
  mode: Schema.Literals(['full', 'diff', 'unchanged']),
  content: Schema.String,
  addedLines: Schema.Number,
  removedLines: Schema.Number,
  totalLines: Schema.Number,
  bytesSaved: Schema.Number,
})
export type SnapshotDiffResult = Schema.Schema.Type<typeof snapshotDiffResultSchema>

export function diffTabSnapshot(input: {
  tabId: string
  previous?: string
  current: string
  forceFull?: boolean
}): SnapshotDiffResult {
  const currentLines = input.current.split('\n')
  if (input.forceFull || input.previous === undefined) {
    return {
      tabId: input.tabId,
      mode: 'full',
      content: input.current,
      addedLines: currentLines.length,
      removedLines: 0,
      totalLines: currentLines.length,
      bytesSaved: 0,
    }
  }
  if (input.previous === input.current) {
    const content = `[Snapshot unchanged for tab ${input.tabId} (${currentLines.length} lines). Pass full:true to force full snapshot.]`
    return {
      tabId: input.tabId,
      mode: 'unchanged',
      content,
      addedLines: 0,
      removedLines: 0,
      totalLines: currentLines.length,
      bytesSaved: Math.max(0, input.current.length - content.length),
    }
  }
  const prevLines = input.previous.split('\n')
  const prevSet = new Set(prevLines)
  const currSet = new Set(currentLines)
  const added = currentLines.filter((line) => !prevSet.has(line))
  const removed = prevLines.filter((line) => !currSet.has(line))
  const diffBody = [
    `[Snapshot diff for tab ${input.tabId}: +${added.length}/-${removed.length} of ${currentLines.length} lines]`,
    ...removed.slice(0, 60).map((line) => `- ${line}`),
    ...added.slice(0, 120).map((line) => `+ ${line}`),
  ].join('\n')
  if (diffBody.length >= input.current.length) {
    return {
      tabId: input.tabId,
      mode: 'full',
      content: input.current,
      addedLines: added.length,
      removedLines: removed.length,
      totalLines: currentLines.length,
      bytesSaved: 0,
    }
  }
  return {
    tabId: input.tabId,
    mode: 'diff',
    content: diffBody,
    addedLines: added.length,
    removedLines: removed.length,
    totalLines: currentLines.length,
    bytesSaved: Math.max(0, input.current.length - diffBody.length),
  }
}

/** #6: Resumable failed/stopped multi-step workflows + derived run wait states. */
export const automationRunWaitReasonSchema = Schema.Literals(['permission', 'question', 'quiet'])
export type AutomationRunWaitReason = Schema.Schema.Type<typeof automationRunWaitReasonSchema>

export const automationRunWaitingSchema = mutableStruct({
  on: automationRunWaitReasonSchema,
  since: Schema.Number,
  what: Schema.optional(Schema.String),
})
export type AutomationRunWaiting = Schema.Schema.Type<typeof automationRunWaitingSchema>

export function deriveAutomationRunWaitState(input: {
  status: string
  pendingPermission?: { since: number; title?: string }
  pendingQuestion?: { since: number; title?: string }
  lastActivityAt: number
  now: number
  quietThresholdMs?: number
}): AutomationRunWaiting | undefined {
  if (
    input.status === 'done' ||
    input.status === 'completed' ||
    input.status === 'failed' ||
    input.status === 'cancelled' ||
    input.status === 'stopped'
  ) {
    return undefined
  }
  if (input.pendingPermission) {
    return {
      on: 'permission',
      since: input.pendingPermission.since,
      ...(input.pendingPermission.title ? { what: input.pendingPermission.title } : {}),
    }
  }
  if (input.pendingQuestion) {
    return {
      on: 'question',
      since: input.pendingQuestion.since,
      ...(input.pendingQuestion.title ? { what: input.pendingQuestion.title } : {}),
    }
  }
  const threshold = input.quietThresholdMs ?? 10 * 60 * 1000
  if (input.now - input.lastActivityAt >= threshold) {
    return {
      on: 'quiet',
      since: input.lastActivityAt,
      what: `No output for ${Math.floor((input.now - input.lastActivityAt) / 60000)}m`,
    }
  }
  return undefined
}

export const workflowNodeExecutionSchema = mutableStruct({
  nodeId: Schema.String,
  status: Schema.Literals(['pending', 'running', 'completed', 'failed', 'stopped', 'skipped']),
  output: Schema.optional(Schema.String),
})
export type WorkflowNodeExecution = Schema.Schema.Type<typeof workflowNodeExecutionSchema>

export const workflowResumePlanSchema = mutableStruct({
  runId: Schema.String,
  skipNodeIds: mutableArray(Schema.String),
  resumeNodeIds: mutableArray(Schema.String),
  canResume: Schema.Boolean,
  reason: Schema.String,
})
export type WorkflowResumePlan = Schema.Schema.Type<typeof workflowResumePlanSchema>

/** Plans resuming a failed or stopped workflow run while skipping already-completed nodes. */
export function planWorkflowResume(input: {
  runId: string
  runStatus: string
  nodes: readonly WorkflowNodeExecution[]
}): WorkflowResumePlan {
  if (
    input.runStatus !== 'failed' &&
    input.runStatus !== 'stopped' &&
    input.runStatus !== 'cancelled'
  ) {
    return {
      runId: input.runId,
      skipNodeIds: [],
      resumeNodeIds: [],
      canResume: false,
      reason: `Run is ${input.runStatus}; only failed or stopped runs can resume.`,
    }
  }
  const skipNodeIds = input.nodes.filter((n) => n.status === 'completed').map((n) => n.nodeId)
  const resumeNodeIds = input.nodes.filter((n) => n.status !== 'completed').map((n) => n.nodeId)
  return {
    runId: input.runId,
    skipNodeIds,
    resumeNodeIds,
    canResume: resumeNodeIds.length > 0,
    reason:
      resumeNodeIds.length > 0
        ? `Skipping ${skipNodeIds.length} completed step(s); resuming ${resumeNodeIds.length} remaining step(s).`
        : 'All workflow steps already completed.',
  }
}

/** #9: In-place automation updates (preserving ID, run count, saved state) + custom event sources. */
export const automationInPlaceUpdateSchema = mutableStruct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
  triggerCron: Schema.optional(Schema.String),
  timezone: Schema.optional(Schema.String),
  gateScript: Schema.optional(Schema.Union([Schema.String, Schema.Literal(false)])),
  gateTimeoutSeconds: Schema.optional(Schema.Union([Schema.Number, Schema.Literal(false)])),
  timeoutSeconds: Schema.optional(Schema.Union([Schema.Number, Schema.Literal(false)])),
  expiresAt: Schema.optional(Schema.Union([Schema.String, Schema.Literal(false)])),
  enabled: Schema.optional(Schema.Boolean),
})
export type AutomationInPlaceUpdate = Schema.Schema.Type<typeof automationInPlaceUpdateSchema>

export const customEventSourceSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(['webhook', 'cron-script', 'file-watch', 'http-poll']),
  enabled: Schema.Boolean,
  targetUrl: Schema.optional(Schema.String),
  secretHeader: Schema.optional(Schema.String),
  filterExpression: Schema.optional(Schema.String),
  pollIntervalSeconds: Schema.optional(Schema.Number),
  createdAt: Schema.String,
  updatedAt: Schema.String,
})
export type CustomEventSource = Schema.Schema.Type<typeof customEventSourceSchema>
