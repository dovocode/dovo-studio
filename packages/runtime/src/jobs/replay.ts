import { isDeepStrictEqual } from 'node:util'
import {
  automationDryRunFieldUse,
  dryRunScenario,
  dryRunScenarioDifferences,
  type Automation,
  type AutomationReplay,
  type AutomationDryRunInput,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { redact } from '../storage/activity.js'
import type { StoredRun } from './run-state.js'
import { dryRunAutomation } from './dry-run.js'

export function replayAutomation(
  run: StoredRun,
  current: Automation | undefined,
  context: Parameters<typeof dryRunAutomation>[1],
) {
  if (run.status === 'running' || run.status === 'waiting')
    throw new HttpError(409, 'Wait for this run to finish before replaying it.')
  const limitations = new Set<string>()
  const trigger = (flow: Automation) =>
    flow.nodes.find((node) => node.data.kind === 'trigger')?.data
  const original = trigger(run.flow)
  const usage = automationDryRunFieldUse(run.flow)
  if (usage.payload && run.triggerPayload === undefined)
    throw new HttpError(409, 'This run has no retained event. Use a sample dry run instead.')
  if (usage.scheduledFor && !run.scheduledFor)
    throw new HttpError(409, 'This run has no retained schedule time.')
  if (usage.source && run.sourceText === undefined && run.outcome !== 'unchanged')
    throw new HttpError(409, 'The monitored source was not retained for this run.')
  if (original?.github?.label || original?.github?.requireWriteAccess)
    limitations.add('Live GitHub labels and actor permissions are not checked.')
  const failed = run.status === 'failed' ? run.failedNodeId : undefined
  if (failed)
    limitations.add('The original failure is simulated at the same step if it still exists.')
  else if (run.status !== 'completed')
    limitations.add('The original interruption cannot be simulated.')
  const simulate = (flow: Automation) => {
    const results = automationDryRunFieldUse(flow).results.flatMap(({ id }) => {
      const step = run.steps?.find((step) => step.nodeId === id)
      const output = run.outputs?.[id]
      if (
        !step ||
        step.status !== 'completed' ||
        !step.turnId ||
        output?.taskId !== step.taskId ||
        output?.result === undefined
      ) {
        limitations.add('Some structured task results are unavailable.')
        return []
      }
      return [[id, redact(output.result)] as const]
    })
    const stepResults = JSON.stringify(Object.fromEntries(results))
    if (stepResults.length > 16384)
      throw new HttpError(413, 'The recorded step results exceed the replay limit.')
    const input: AutomationDryRunInput = {
      payload: redact(run.triggerPayload),
      scheduledFor: run.scheduledFor,
      sourceUnchanged: run.outcome === 'unchanged',
      sourceText: run.sourceText === undefined ? undefined : String(redact(run.sourceText)),
      stepResults,
    }
    const result = dryRunAutomation({ flow, input, stopAt: failed }, context)
    const path = {
      outcome: result.outcome,
      steps: result.steps.map(({ nodeId, label, status }) => ({
        nodeId,
        label: String(redact(label)),
        status,
      })),
      issues: [...result.issues, ...result.warnings].map((issue) => String(redact(issue))),
    }
    return { result, path }
  }
  const saved = simulate(run.flow)
  const comparison: AutomationReplay = { recorded: saved.path, changes: [], limitations: [] }
  const target = current && trigger(current)
  if (!current) limitations.add('The current automation was deleted.')
  else if (
    original?.trigger !== target?.trigger ||
    !isDeepStrictEqual(run.flow.monitor, current.monitor) ||
    !isDeepStrictEqual(original?.mcpEvent, target?.mcpEvent) ||
    original?.github?.repository !== target?.github?.repository ||
    original?.github?.host !== target?.github?.host ||
    original?.github?.event !== target?.github?.event
  )
    limitations.add('The source or trigger changed. Only the recorded definition can be replayed.')
  else {
    const next = simulate(current)
    comparison.current = next.path
    const baseline = dryRunScenario(run.id, 'Recorded run', { flow: run.flow }, saved.result)
    comparison.changes = dryRunScenarioDifferences(baseline, next.result).map((change) =>
      String(redact(change)),
    )
    const nodes = new Map(run.flow.nodes.map((node) => [node.id, node.data]))
    for (const node of current.nodes) {
      if (nodes.has(node.id) && !isDeepStrictEqual(nodes.get(node.id), node.data))
        comparison.changes.push('Changed settings for ' + String(redact(node.data.label)))
    }
    if (!isDeepStrictEqual(run.flow.policy, current.policy))
      comparison.changes.push('Run policy changed.')
    if (!isDeepStrictEqual(run.flow.edges, current.edges))
      comparison.changes.push('Step connections changed.')
  }
  const report: AutomationReplay = { ...comparison, limitations: [...limitations] }
  const scenario = dryRunScenario(
    run.id,
    'Replay ' + run.createdAt,
    { flow: run.flow, stopAt: failed },
    saved.result,
  )
  return { report, scenario }
}

/** Only include effects recorded inside the retained worker turn. Never use a shared Bot's
 * history or consult the external service during a comparison. */
export function replayEvidence(
  db: import('better-sqlite3').Database,
  store: import('../storage/workspace.js').WorkspaceStore,
  run: StoredRun,
  ownedTaskIds: readonly string[],
): NonNullable<AutomationReplay['evidence']> {
  const evidence: NonNullable<AutomationReplay['evidence']> = []
  for (const step of run.steps ?? []) {
    if (!step.taskId || !step.turnId || !ownedTaskIds.includes(step.taskId)) continue
    const worker = store.get().tasks.find((t) => t.id === step.taskId)
    if (!worker || worker.bot) continue
    const turn = store.task(worker.id).turns?.find((t) => t.id === step.turnId)
    if (
      !turn?.finishedAt ||
      turn.startedAt < run.createdAt ||
      (run.finishedAt && turn.finishedAt > run.finishedAt)
    )
      continue
    const actions = db
      .prepare<
        [string, string, string],
        { actionId: string; server: string; tool: string; status: string }
      >(
        'SELECT action_id AS actionId,server,tool,status FROM mcp_action_receipts WHERE task_id=? AND created_at BETWEEN ? AND ? ORDER BY created_at,rowid',
      )
      .all(worker.id, turn.startedAt, turn.finishedAt)
    const revision = turn.checkpoint?.after
    const checks = revision
      ? db
          .prepare<[string, string, string, string], { command: string; status: string }>(
            'SELECT command,status FROM revision_checks WHERE task_id=? AND revision=? AND verified_at BETWEEN ? AND ? ORDER BY verified_at,rowid',
          )
          .all(worker.id, revision, turn.startedAt, turn.finishedAt)
      : []
    evidence.push({
      nodeId: step.nodeId,
      revision,
      turnId: turn.id,
      checks: checks.map(({ command, status }) => ({ command: String(redact(command)), status })),
      actions: actions.map(({ actionId, server, tool, status }) => ({
        actionId,
        server: String(redact(server)),
        tool: String(redact(tool)),
        status,
      })),
    })
  }
  return evidence
}
