import { routineMonitorUrl } from './routine-policy.js'
import { githubPipelineAttempt } from './pipeline-wait.js'
import { isRruleSchedule, nextRruleOccurrence } from './rrule.js'
import { mcpEventArguments, mcpEventBotId } from './triggers.js'
import { CronDate, CronExpressionParser } from 'cron-parser'
import { resolveTaskAgent } from '../workspace.js'
import { hasAcpLaunch } from '../tasks/acp-harness.js'
import { builtInAgentPresets } from '../tasks/agent-presets.js'
import { supportsAccess } from '../auth/access.js'
import type { Automation, Task, Workspace } from '../workspace.js'

/** Resolve the next scheduled timestamp (ms) for either a cron expression or an RFC 5545 RRULE. */
export function nextScheduleTime(
  schedule: string,
  timezone: string,
  currentDate = new Date(),
): number {
  if (!schedule.trim() || !timezone.trim()) throw new Error('Missing schedule')
  new Intl.DateTimeFormat('en', { timeZone: timezone })
  if (isRruleSchedule(schedule)) {
    return Date.parse(nextRruleOccurrence(schedule, currentDate, timezone))
  }
  return CronExpressionParser.parse(schedule, { tz: timezone, currentDate }).next().getTime()
}

/** Only completed ancestors may supply inputs, including across review gates. */
export function automationInputSources(flow: Pick<Automation, 'nodes' | 'edges'>, nodeId: string) {
  const ancestors = new Set<string>()
  const pending = [nodeId]
  while (pending.length) {
    const target = pending.pop()!
    for (const edge of flow.edges) {
      if (edge.target !== target || ancestors.has(edge.source)) continue
      ancestors.add(edge.source)
      pending.push(edge.source)
    }
  }
  return flow.nodes.filter(
    (node) => node.id !== nodeId && node.data.kind === 'task' && ancestors.has(node.id),
  )
}

/** Derive Bot job identity from the saved targets, including unavailable Bots. */
export function automationBotJobSummary(
  flow: Pick<Automation, 'nodes'>,
  tasks: readonly Pick<Task, 'id' | 'title' | 'bot'>[],
): string | null {
  const jobs = flow.nodes.filter((node) => node.data.kind === 'task' && node.data.botId)
  if (!jobs.length) return null
  const ids = new Set(jobs.map((node) => node.data.botId))
  const names = [...ids].map((id) => {
    const bot = tasks.find((task) => task.id === id && task.bot)
    return bot?.title || 'Unavailable Bot'
  })
  return `${jobs.length === 1 ? 'Bot job' : 'Bot jobs'} · ${names.join(', ')}`
}

/** Reject invalid calendar dates and DST gaps instead of silently changing the reminder time. */
export function automationOnceTime(runAt: string | undefined, timezone: string): number {
  if (!runAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(runAt) || !timezone.trim())
    throw new Error('Enter a valid date, time and time zone.')
  new Intl.DateTimeFormat('en', { timeZone: timezone })
  const date = new CronDate(runAt, timezone)
  const pad = (value: number) => String(value).padStart(2, '0')
  const local = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (local !== runAt) throw new Error('Enter a valid date, time and time zone.')
  return date.getTime()
}

export function automationReviewLink(value: string | undefined) {
  if (!value?.trim()) return undefined
  try {
    const url = new URL(value)
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password)
      return url.href
  } catch {
    return undefined
  }
  return undefined
}

export function automationIssues(
  flow: Automation,
  /** Pass `tasks` to check Bot step targets; clients without thread data skip that check. */
  workspace: Pick<Workspace, 'agents' | 'repositories'> & {
    agentsFor?: (repositoryId: string) => Workspace['agents']
    tasks?: readonly { id: string; bot?: unknown; archivedAt?: string | null }[]
  },
): string[] {
  const errors: string[] = []
  if (flow.monitor) {
    try {
      const hasUrl = Boolean(flow.monitor.url.trim())
      const hasPrecheck = Boolean(flow.monitor.precheck?.command.trim())
      if (flow.monitor.mcp) {
        if (hasUrl) throw new Error('Choose one monitoring source.')
        const targets = new Set(
          flow.nodes.filter((node) => node.data.kind === 'task').map((node) => node.data.botId),
        )
        if (targets.size !== 1 || ![...targets][0])
          throw new Error('MCP monitoring needs one Bot target.')
        if (!flow.monitor.mcp.server.trim() || !flow.monitor.mcp.uri.trim())
          throw new Error('Choose an MCP server and resource URI.')
      } else if (hasUrl) {
        routineMonitorUrl(flow.monitor.url)
      } else if (!hasPrecheck) {
        throw new Error('Choose a monitoring source or shell precheck command.')
      }
      if (flow.monitor.precheck && !flow.monitor.precheck.command.trim()) {
        throw new Error('Enter a shell precheck command.')
      }
    } catch {
      errors.push(
        'Choose an HTTP or HTTPS source without credentials, an MCP resource for one Bot target, or a shell precheck command.',
      )
    }
  }
  if (flow.policy?.quietHours) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: flow.policy.quietHours.timezone })
    } catch {
      errors.push('Enter a valid quiet-hours time zone.')
    }
  }
  if (!flow.name.trim()) errors.push('Give the automation a name.')
  const ids = new Set(flow.nodes.map((node) => node.id))
  if (ids.size !== flow.nodes.length) errors.push('Use unique node ids.')
  const triggers = flow.nodes.filter((node) => node.data.kind === 'trigger')
  if (triggers.length !== 1) errors.push('Use exactly one trigger.')
  if (!flow.nodes.some((node) => node.data.kind === 'task')) errors.push('Add at least one task.')
  const links = new Set<string>()
  for (const edge of flow.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target))
      errors.push('Remove connections to missing nodes.')
    const key = JSON.stringify([edge.source, edge.target])
    if (links.has(key)) errors.push('Remove duplicate connections.')
    links.add(key)
    if (triggers.some((node) => node.id === edge.target))
      errors.push('A trigger cannot have an incoming connection.')
  }
  const visited = new Set<string>(),
    visiting = new Set<string>()
  function visit(id: string) {
    if (visiting.has(id)) {
      errors.push('Remove circular connections.')
      return
    }
    if (visited.has(id)) return
    visiting.add(id)
    for (const edge of flow.edges.filter((edge) => edge.source === id)) visit(edge.target)
    visiting.delete(id)
    visited.add(id)
  }
  for (const trigger of triggers) visit(trigger.id)
  if (flow.nodes.some((node) => !visited.has(node.id)))
    errors.push('Connect every node to the trigger.')
  for (const node of flow.nodes) {
    const data = node.data
    if (data.stepPool && data.kind !== 'task')
      errors.push(`Only task steps can use a shared step pool. Check ${data.label}.`)
    if (data.stepPool && (!Number.isSafeInteger(data.stepPool.limit) || data.stepPool.limit < 1))
      errors.push(`Enter a positive concurrent step limit for ${data.label}.`)
    if (data.reviewPrompt && (data.kind !== 'review' || data.pipelineWait))
      errors.push(`Review instructions need a human review step. Check ${data.label}.`)
    if (data.reviewPrompt?.link?.trim() && !automationReviewLink(data.reviewPrompt.link))
      errors.push(`Enter an HTTP or HTTPS review link without credentials for ${data.label}.`)
    if (data.resultSchema !== undefined) {
      try {
        const schema: unknown = JSON.parse(data.resultSchema)
        if (data.kind !== 'task' || !schema || typeof schema !== 'object' || Array.isArray(schema))
          throw new Error('Expected a JSON Schema object on a task step')
      } catch {
        errors.push(`Enter a JSON Schema object for ${data.label}.`)
      }
    }
    if (data.inputFrom?.length) {
      const sources = new Set(automationInputSources(flow, node.id).map((source) => source.id))
      if (
        data.kind !== 'task' ||
        new Set(data.inputFrom).size !== data.inputFrom.length ||
        data.inputFrom.some((id) => !sources.has(id))
      )
        errors.push(`Choose connected preceding tasks as inputs for ${data.label}.`)
    }
    if (!data.label.trim()) errors.push('Give every node a name.')
    if (data.pipelineWait) {
      const wait = data.pipelineWait
      if (data.kind !== 'review') errors.push(`Use a separate CI gate for ${data.label}.`)
      if (!workspace.repositories.some((repo) => repo.id === data.repositoryId && !repo.kind))
        errors.push(`Choose a GitHub project for ${data.label}.`)
      if (wait.resultStepId) {
        if (
          wait.url.trim() ||
          !automationInputSources(flow, node.id).some(
            (source) => source.id === wait.resultStepId && source.data.resultSchema !== undefined,
          )
        )
          errors.push(`Choose one preceding task with a result schema for ${data.label}.`)
      } else {
        try {
          githubPipelineAttempt(wait.url)
        } catch (error) {
          errors.push((error as Error).message)
        }
      }
      if (
        !Number.isInteger(wait.timeoutMinutes) ||
        wait.timeoutMinutes < 1 ||
        wait.timeoutMinutes > 1440
      )
        errors.push(`Enter a wait between 1 and 1440 minutes for ${data.label}.`)
    }
    if (data.kind === 'trigger' && data.trigger === 'once') {
      try {
        automationOnceTime(data.runAt, data.timezone)
      } catch {
        errors.push('Enter a valid date, time and time zone.')
      }
    }
    if (data.kind === 'trigger' && data.trigger === 'schedule') {
      try {
        nextScheduleTime(data.schedule, data.timezone)
      } catch {
        errors.push('Enter a valid cron expression and time zone.')
      }
    }
    if (data.kind === 'trigger' && data.trigger === 'github') {
      const config = data.github
      if (!config || !/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9][A-Za-z0-9-]*)+$/.test(config.host))
        errors.push('Enter a GitHub hostname, such as github.com.')
      if (
        !config ||
        !/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(config.repository)
      )
        errors.push('Enter a GitHub repository as owner/repository.')
      if (
        config?.event === 'pull_request.synchronized' &&
        (config.actor || config.requireWriteAccess)
      )
        errors.push('PR synchronization polling cannot filter by pusher or write access.')
      if (config?.actor && !/^[A-Za-z0-9][A-Za-z0-9-]*(?:\[bot\])?$/.test(config.actor))
        errors.push('Enter a GitHub actor login without @.')
    }
    if (data.kind === 'trigger' && data.trigger === 'mcp-event') {
      if (!mcpEventBotId(flow)) errors.push('MCP event triggers need one Bot for all task steps.')
      if (!data.mcpEvent?.server.trim() || !data.mcpEvent.name.trim())
        errors.push('Enter an MCP server and event name.')
      if (data.mcpEvent) {
        try {
          mcpEventArguments(data.mcpEvent)
        } catch {
          errors.push('MCP event arguments must be a JSON object.')
        }
      }
    }
    if (data.kind === 'task' && data.botId !== undefined) {
      // A Bot step runs in an isolated worker with the Bot's current settings.
      // Dormant normal-step settings (harness, agent, project, linked projects) are ignored.
      if (!data.objective.trim()) errors.push(`Add instructions to ${data.label}.`)
      const target = workspace.tasks?.find((task) => task.id === data.botId)
      if (workspace.tasks && (!target?.bot || target.archivedAt))
        errors.push(`Choose an available Bot for ${data.label}.`)
    } else if (data.kind === 'task') {
      const checkouts = data.linkedCheckouts ?? []
      if (new Set(checkouts.map((item) => item.id)).size !== checkouts.length)
        errors.push(`Use unique linked checkout IDs for ${data.label}.`)
      for (const link of checkouts) {
        const repo = workspace.repositories.find((item) => item.id === link.repositoryId)
        if (!repo || repo.kind === 'scratch')
          errors.push(`Choose an available linked project for ${data.label}.`)
        if (repo?.kind && link.execution === 'worktree')
          errors.push(`Linked project does not support worktrees in ${data.label}.`)
      }
      if (!data.objective.trim()) errors.push(`Add instructions to ${data.label}.`)
      const agents = workspace.agentsFor?.(data.repositoryId) ?? [
        ...workspace.agents,
        ...builtInAgentPresets(),
      ]
      const agent = resolveTaskAgent({ ...data, id: node.id }, agents)
      // With no explicit agent or harness, Tasks.create applies the project defaults.
      if (!agent && (data.agentId || data.harness))
        errors.push(`Choose an agent for ${data.label}.`)
      if (agent && !supportsAccess(agent.provider, agent.permission))
        errors.push(`Choose a supported permission mode for ${data.label}.`)
      if (agent?.provider === 'acp' && !hasAcpLaunch(agent))
        errors.push(`Choose an installed ACP agent or executable for ${data.label}.`)
      if (!workspace.repositories.some((repo) => repo.id === data.repositoryId))
        errors.push(`Choose a repository for ${data.label}.`)
    }
  }
  return [...new Set(errors)]
}
