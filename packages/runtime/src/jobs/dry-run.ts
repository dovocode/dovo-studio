import {
  automationDryRunDefaults,
  automationDryRunStepResults,
  botPaused,
  githubEventChoices,
  pipelineWaitUrl,
  projectDisplayName,
  resolveTaskAgent,
  type AutomationData,
  type AutomationDryRun,
  type AutomationDryRunRequest,
  type AutomationNode,
  type TaskSummary,
  type Workspace,
} from '@dovo/protocol'
import { ROUTINE_SOURCE_TEXT_LIMIT } from './source-monitor.js'
import type { Schema } from 'effect'
import { precedingStepResult, taskStepObjective, triggerContext } from './step-input.js'
import { stepResultInstructions, validateStepResult } from './step-result.js'
import { runtimeAutomationIssues } from './validation.js'
import type { McpAutomationInput } from '../mcp-events/subscriptions.js'

type DryRunStepKind = AutomationData['kind'] | 'source' | 'pipeline-wait'
type DryRunStep = AutomationDryRun['steps'][number]

/**
 * How a dry run treats each step kind. `pure` steps run for real because they only read the
 * sample input and saved settings. `external` steps are simulated because a real run would write
 * outside the run: start threads and agents, wait for people, or read external sources.
 * A new step kind fails typechecking here until someone classifies it.
 */
export const dryRunStepEffects = {
  /** Resolves the sample input and applies trigger filters. It never fires a trigger. */
  trigger: 'pure',
  /** Creates a thread or Bot worker. Its agent can change files, call tools and open PRs. */
  task: 'external',
  /** Waits for a person to approve the run. */
  review: 'external',
  /** Reads the selected GitHub Actions attempt. */
  'pipeline-wait': 'external',
  /** Reads an HTTP URL or MCP resource before the steps. */
  source: 'external',
} as const satisfies Record<DryRunStepKind, 'pure' | 'external'>

/** Unknown step kinds, for example from a newer client, are simulated. */
export function dryRunStepEffect(kind: string): 'pure' | 'external' {
  for (const [known, effect] of Object.entries(dryRunStepEffects)) if (known === kind) return effect
  return 'external'
}

export type DryRunContext = {
  workspace: Pick<Workspace, 'agents' | 'repositories'> & {
    tasks: readonly TaskSummary[]
    agentsFor?: (repositoryId: string) => Workspace['agents']
  }
  now?: number
  /** The managed-policy message when webhook tasks are blocked. */
  webhookBlocked?: string
  /** Sample input from an event explicitly selected for a manual run. */
  mcpEvent?: McpAutomationInput
}

/**
 * Evaluate a flow with sample data. This is a pure function of the request and a workspace
 * snapshot: it saves nothing, starts nothing and sends nothing.
 */
export function dryRunAutomation(
  request: AutomationDryRunRequest,
  context: DryRunContext,
): AutomationDryRun {
  const { flow } = request
  const now = context.now ?? Date.now()
  const trigger = flow.nodes.find((node) => node.data.kind === 'trigger')
  const input = {
    ...automationDryRunDefaults(flow, now),
    ...request.input,
    ...(context.mcpEvent === undefined ? {} : { payload: context.mcpEvent }),
  }
  const result: AutomationDryRun = {
    outcome: 'completed',
    trigger: trigger?.data.trigger ?? 'manual',
    generated: !request.input && context.mcpEvent === undefined,
    input,
    issues: runtimeAutomationIssues(flow, context.workspace),
    warnings: [],
    steps: [],
    unexercised: [],
  }
  const unreached = (node: AutomationNode): DryRunStep => ({
    nodeId: node.id,
    label: node.data.label,
    kind: node.data.pipelineWait ? 'pipeline-wait' : node.data.kind,
    status: 'not-reached',
    inputs: [],
  })
  let samples = new Map<string, Schema.Json>()
  try {
    samples = automationDryRunStepResults(flow, input)
  } catch (error) {
    result.issues.push(error instanceof Error ? error.message : String(error))
  }
  if (!trigger || result.issues.length) {
    result.outcome = 'invalid'
    result.steps = flow.nodes.map(unreached)
    return result
  }
  const kind = trigger.data.trigger
  const eventConfig = trigger.data.mcpEvent
  const automatic = kind !== 'manual'
  // Real runs pass trigger data only for deliveries. Schedules pass their due time to Bot workers.
  const triggerPayload =
    context.mcpEvent ??
    (kind === 'webhook' || kind === 'github' || kind === 'mcp-event' ? input.payload : undefined)
  const monitor = flow.monitor
  const source =
    monitor && input.sourceText
      ? {
          sourceUrl: monitor.mcp
            ? `mcp:${JSON.stringify([monitor.mcp.server, monitor.mcp.uri])}`
            : monitor.url,
          sourceText: input.sourceText.slice(0, ROUTINE_SOURCE_TEXT_LIMIT),
        }
      : {}
  if (automatic && !flow.enabled)
    result.warnings.push(
      'Automatic triggers are paused. This trigger starts no runs until you enable it.',
    )
  if (kind === 'webhook' && context.webhookBlocked) result.warnings.push(context.webhookBlocked)

  const done = new Set<string>()
  while (result.outcome === 'completed') {
    // Same order as a real run: the first saved node whose predecessors have finished.
    const node = flow.nodes.find(
      (item) =>
        !done.has(item.id) &&
        flow.edges.filter((edge) => edge.target === item.id).every((edge) => done.has(edge.source)),
    )
    if (!node) break
    done.add(node.id)
    const nodeKind: string = node.data.pipelineWait ? 'pipeline-wait' : node.data.kind
    const effect = dryRunStepEffect(nodeKind)
    if (nodeKind === 'trigger' && effect === 'pure') {
      result.steps.push(triggerStep(node, input, triggerPayload, result))
      if (monitor && result.outcome === 'completed') result.steps.push(sourceStep(node, monitor))
      continue
    }
    const stop = request.stopAt === node.id
    if (stop) result.outcome = 'stopped'
    if (nodeKind === 'task') result.steps.push(taskStep(node, stop))
    else if (nodeKind === 'pipeline-wait' && node.data.pipelineWait) {
      const config = node.data.pipelineWait
      const sample = config.resultStepId ? samples.get(config.resultStepId) : undefined
      const ciOutcome = input.pipelineOutcome ?? (stop ? 'failure' : 'success')
      const ciStopped = ciOutcome !== 'success'
      if (ciStopped) result.outcome = 'stopped'
      const ciOutput =
        ciOutcome === 'timed_out'
          ? `Simulated CI timeout after ${config.timeoutMinutes} minutes. The run stops here.`
          : ciOutcome === 'cancelled'
            ? 'Simulated CI cancellation. The run stops here.'
            : ciOutcome === 'unavailable'
              ? 'Simulated CI unavailable (GitHub Actions unreachable or unconfigured). The run stops here.'
              : ciOutcome === 'failure'
                ? 'Simulated CI failure. The run stops here.'
                : 'Simulated CI success.'
      const step: DryRunStep = {
        ...unreached(node),
        status: 'simulated',
        output: ciOutput,
        inputs: [
          { name: 'Timeout', value: `${config.timeoutMinutes} minutes` },
          { name: 'Simulated CI outcome', value: ciOutcome },
        ],
      }
      if (config.resultStepId && sample === undefined) {
        step.inputs.push({ name: 'Attempt source', value: config.resultStepId })
        result.unexercised.push(
          `The exact CI attempt for "${node.data.label}". Supply a sample result for ${config.resultStepId}.`,
        )
      } else {
        try {
          step.inputs.push({
            name: 'GitHub Actions attempt',
            value: pipelineWaitUrl(config, sample),
          })
        } catch (error) {
          result.outcome = 'stopped'
          step.output = 'The sample did not identify a GitHub Actions attempt.'
          step.note = error instanceof Error ? error.message : String(error)
        }
      }
      result.steps.push(step)
      if (!ciStopped) {
        result.unexercised.push(
          `CI failure, timeout, cancellation, or unavailable at "${node.data.label}".`,
        )
      }
    } else if (nodeKind === 'review')
      result.steps.push({
        nodeId: node.id,
        label: node.data.label,
        kind: nodeKind,
        status: 'simulated',
        inputs: [{ name: 'Waits for', value: 'A person to approve or reject the run' }],
        output: stop ? 'Simulated rejection. The run stops here.' : 'Simulated approval.',
      })
    else
      result.steps.push({
        nodeId: node.id,
        label: node.data.label,
        kind: nodeKind,
        status: 'simulated',
        inputs: [],
        output: stop ? 'Simulated failure. The run stops here.' : 'Simulated.',
        note: 'Dovo does not know this step kind, so the dry run did not run it.',
      })
    if (nodeKind === 'review')
      result.unexercised.push(
        stop ? `Approval at "${node.data.label}".` : `Rejection at "${node.data.label}".`,
      )
    else if (nodeKind !== 'pipeline-wait' && !stop && result.outcome === 'completed')
      result.unexercised.push(`Failure of "${node.data.label}".`)
  }
  const hasLimits = Boolean(flow.policy?.minutes || flow.policy?.tokens || flow.policy?.costUsd)
  if (hasLimits && input.simulatedUsage) {
    const breaches: string[] = []
    const policyInputs: DryRunStep['inputs'] = []
    if (flow.policy?.minutes !== undefined) {
      const used = input.simulatedUsage.minutes ?? 0
      policyInputs.push({ name: 'Minutes', value: `${used} / ${flow.policy.minutes}` })
      if (used > flow.policy.minutes)
        breaches.push(`Minutes limit exceeded (${used}m > ${flow.policy.minutes}m).`)
    }
    if (flow.policy?.tokens !== undefined) {
      const used = input.simulatedUsage.tokens ?? 0
      policyInputs.push({ name: 'Tokens', value: `${used} / ${flow.policy.tokens}` })
      if (used > flow.policy.tokens)
        breaches.push(`Token limit exceeded (${used} > ${flow.policy.tokens}).`)
    }
    if (flow.policy?.costUsd !== undefined) {
      const used = input.simulatedUsage.costUsd ?? 0
      policyInputs.push({
        name: 'Cost (USD)',
        value: `$${used.toFixed(2)} / $${flow.policy.costUsd.toFixed(2)}`,
      })
      if (used > flow.policy.costUsd)
        breaches.push(
          `Cost limit exceeded ($${used.toFixed(2)} > $${flow.policy.costUsd.toFixed(2)}).`,
        )
    }
    if (breaches.length && result.outcome === 'completed') result.outcome = 'stopped'
    result.steps.push({
      nodeId: `${trigger.id}:policy`,
      label: 'Spending limits',
      kind: 'policy',
      status: 'ran',
      inputs: policyInputs,
      output: breaches.length
        ? `Simulated spending limit reached. ${breaches.join(' ')}`
        : 'Within routine spending limits.',
    })
  }
  for (const node of flow.nodes)
    if (!done.has(node.id)) {
      result.steps.push(unreached(node))
      result.unexercised.push(`"${node.data.label}" was not reached.`)
    }
  if (hasLimits && !input.simulatedUsage)
    result.unexercised.push(
      'Routine limits for time, tokens and cost. Provide simulatedUsage to test them in a dry run.',
    )
  if (flow.policy?.quietHours)
    result.unexercised.push(
      'Quiet hours. During them, a real run delays successful Bot reports and sends no push notification for successful work.',
    )
  if (monitor && result.steps.some((step) => step.kind === 'task' && step.status === 'simulated'))
    result.unexercised.push(
      'The previous successful source. After the first successful run, task instructions also include it.',
    )
  return result

  function sourceStep(node: AutomationNode, monitor: NonNullable<typeof flow.monitor>): DryRunStep {
    const step: DryRunStep = {
      nodeId: `${node.id}:source`,
      label: 'Monitored source',
      kind: 'source',
      status: 'simulated',
      inputs: [
        {
          name: 'Source',
          value: monitor.mcp ? `MCP ${monitor.mcp.server} · ${monitor.mcp.uri}` : monitor.url,
        },
        ...(monitor.jsonPointer ? [{ name: 'JSON pointer', value: monitor.jsonPointer }] : []),
      ],
      output: input.sourceText
        ? `Simulated. Dovo did not read the source. Sample content:\n${input.sourceText}`
        : 'Simulated. Dovo did not read the source.',
    }
    if (!input.sourceUnchanged) {
      if (automatic)
        result.unexercised.push(
          'Unchanged source content. An automatic run then ends without work.',
        )
      return step
    }
    if (!automatic) {
      step.note = 'Manual runs always continue, so the unchanged sample has no effect.'
      return step
    }
    result.outcome = 'unchanged'
    step.note = 'The sample is unchanged, so an automatic run ends here without work.'
    result.unexercised.push('Changed source content, which runs the steps.')
    return step
  }

  function taskStep(node: AutomationNode, stop: boolean): DryRunStep {
    const data = node.data
    const inputs: DryRunStep['inputs'] = []
    if (data.botId) {
      const bot = context.workspace.tasks.find(
        (task) => task.id === data.botId && task.bot && !task.archivedAt,
      )
      inputs.push(
        { name: 'Destination', value: `Isolated worker for the Bot "${bot?.title ?? data.botId}"` },
        { name: 'Settings', value: "The Bot's saved harness, permissions and notes" },
      )
      if (input.scheduledFor) inputs.push({ name: 'Due time', value: input.scheduledFor })
      if (bot && botPaused(bot))
        result.warnings.push(
          `The Bot "${bot.title}" is paused. A real run fails "${data.label}" until you resume it.`,
        )
    } else {
      const repositories = context.workspace.repositories
      const agent = resolveTaskAgent(
        { ...data, id: node.id },
        context.workspace.agentsFor?.(data.repositoryId) ?? context.workspace.agents,
      )
      inputs.push(
        { name: 'Destination', value: 'New thread for this run' },
        {
          name: 'Project',
          value: projectDisplayName(repositories.find((repo) => repo.id === data.repositoryId)),
        },
        {
          name: 'Checkout',
          value: data.execution === 'worktree' ? 'New worktree' : 'Local checkout',
        },
        {
          name: 'Agent',
          value: agent
            ? [agent.name, agent.model, agent.permission].filter(Boolean).join(' · ')
            : 'Project default',
        },
      )
      if (data.linkedCheckouts?.length)
        inputs.push({
          name: 'Linked projects',
          value: data.linkedCheckouts
            .map((link) =>
              projectDisplayName(repositories.find((repo) => repo.id === link.repositoryId)),
            )
            .join(', '),
        })
    }
    const supplied = (data.inputFrom ?? []).flatMap((id) => {
      const sample = samples.get(id)
      return sample === undefined ? [] : [precedingStepResult(id, JSON.stringify(sample))]
    })
    inputs.push({
      name: 'Instructions',
      value: [
        taskStepObjective(data.objective, {
          triggerPayload,
          mcpEvent:
            context.mcpEvent ??
            (kind === 'mcp-event' && eventConfig ? { server: eventConfig.server } : undefined),
          ...source,
        }),
        ...supplied,
        ...stepResultInstructions(data.resultSchema),
      ].join('\n\n'),
    })
    if (data.resultSchema !== undefined)
      inputs.push({ name: 'Result schema', value: data.resultSchema })
    if (data.inputFrom?.length)
      inputs.push({
        name: 'Preceding step inputs',
        value:
          data.inputFrom
            .map((id) => (samples.has(id) ? `${id} (sample)` : `${id} (no sample)`))
            .join(', ') + (data.inputFiles ? '. Step files are available during a real run.' : ''),
      })
    const sample = samples.get(node.id)
    if (!stop && sample !== undefined && data.resultSchema !== undefined) {
      try {
        validateStepResult(data.resultSchema, sample)
      } catch (error) {
        result.outcome = 'stopped'
        return {
          nodeId: node.id,
          label: data.label,
          kind: data.kind,
          status: 'simulated',
          inputs,
          output: JSON.stringify(sample),
          note: error instanceof Error ? error.message : String(error),
        }
      }
    }
    return {
      nodeId: node.id,
      label: data.label,
      kind: data.kind,
      status: 'simulated',
      inputs,
      output: stop
        ? 'Simulated failure. The run stops here.'
        : sample === undefined
          ? 'Simulated. No thread was created and no agent ran.'
          : `Sample result: ${JSON.stringify(sample)}`,
    }
  }
}

function triggerStep(
  node: AutomationNode,
  input: AutomationDryRun['input'],
  payload: unknown,
  result: AutomationDryRun,
): DryRunStep {
  const data = node.data
  const github = data.trigger === 'github' ? data.github : undefined
  const step: DryRunStep = {
    nodeId: node.id,
    label: data.label,
    kind: data.kind,
    status: 'ran',
    inputs: [
      {
        name: 'Trigger',
        value:
          data.trigger === 'schedule'
            ? `Schedule ${data.schedule} (${data.timezone})`
            : data.trigger === 'once'
              ? `One time ${data.runAt ?? ''} (${data.timezone})`
              : data.trigger === 'webhook'
                ? 'Webhook delivery'
                : github
                  ? `GitHub ${githubEventChoices.find((item) => item.id === github.event)?.name ?? github.event} in ${github.repository}`
                  : data.trigger === 'mcp-event'
                    ? `MCP event ${data.mcpEvent?.name ?? ''} from ${data.mcpEvent?.server ?? ''}`
                    : 'Manual start',
      },
    ],
    output:
      payload !== undefined
        ? "The trigger data is added to each task's instructions."
        : data.trigger === 'schedule' || data.trigger === 'once'
          ? 'Bot workers receive the due time.'
          : 'No trigger data.',
  }
  if (data.trigger === 'schedule' || data.trigger === 'once')
    step.inputs.push({ name: 'Due time', value: input.scheduledFor ?? 'Not set' })
  if (payload !== undefined)
    step.inputs.push({ name: 'Trigger data', value: triggerContext(payload) })
  if (!github) return step
  if (github.actor) {
    const actor =
      payload && typeof payload === 'object' && 'actor' in payload ? payload.actor : undefined
    if (typeof actor !== 'string' || actor.toLowerCase() !== github.actor.toLowerCase()) {
      result.outcome = 'filtered'
      step.note = `${typeof actor === 'string' ? `The event actor "${actor}" does not match` : 'The event has no actor to match'} the actor filter "${github.actor}". A real poll skips this event.`
      result.unexercised.push(`An event from "${github.actor}", which the filter accepts.`)
    } else result.unexercised.push('An event from another actor, which the filter skips.')
  }
  if (github.label)
    result.unexercised.push(
      `The label filter "${github.label}". GitHub checks the current labels when it polls.`,
    )
  if (github.requireWriteAccess)
    result.unexercised.push('The write access check for the event actor. It needs GitHub.')
  return step
}
