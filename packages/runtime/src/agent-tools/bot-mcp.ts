import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  applyBotResources,
  botMcpToolInputSchema,
  botResourceItems,
  botResourcesSchema,
  decode,
  emptyBotResources,
  mcpServerSchema,
  toggleBotResourceEnabled,
  type BotResources,
  type McpServer,
  type TaskSummary,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'

const isEmpty = (resources: BotResources) =>
  !resources.mcpServers.length &&
  !resources.skills.length &&
  !resources.disabledMcpServers.length &&
  !resources.disabledSkills.length

type BotTaskSummary = TaskSummary & { bot: NonNullable<TaskSummary['bot']> }

function requireOwnBot(s: Services, taskId: string): BotTaskSummary {
  const task = s.store.taskSummary(taskId)
  if (!task.bot || task.replica || task.archivedAt)
    throw new HttpError(403, 'Only this computer’s Bot coordinator can manage its own MCP servers.')
  return { ...task, bot: task.bot }
}

function inheritedResources(s: Services, task: BotTaskSummary) {
  return s.store.taskResources({ ...task, bot: { ...task.bot, resources: undefined } })
}

function summarizeMcpServers(s: Services, task: BotTaskSummary) {
  const inherited = inheritedResources(s, task)
  const own = task.bot.resources ?? emptyBotResources()
  const effective = applyBotResources(inherited, { resources: own })
  const meta = new Map(
    botResourceItems(inherited, { resources: own })
      .filter((item) => item.kind === 'mcp')
      .map((item) => [item.name, item]),
  )
  return effective.mcpServers.map((server) => {
    const publicServer = s.store.publicValue(server) as McpServer
    const row = meta.get(server.name)
    return {
      ...publicServer,
      source: row?.source ?? 'bot',
      disabledForBot: row?.disabledForBot ?? false,
    }
  })
}

function commitResources(
  s: Services,
  taskId: string,
  nextResources: BotResources,
  summary: string,
) {
  const validated = decode(botResourcesSchema, nextResources)
  const stored = isEmpty(validated) ? undefined : validated
  s.store.transaction(() => {
    const current = s.store.get().tasks.find((item) => item.id === taskId)?.bot
    if (!current) throw new HttpError(404, 'Bot not found')
    if (isDeepStrictEqual(stored ?? null, current.resources ?? null)) return
    s.store.updateTask(taskId, (task) => ({
      ...task,
      bot: {
        ...current,
        resources: stored,
        revision: randomUUID(),
        updatedAt: new Date().toISOString(),
      },
    }))
    s.activity.add('task', taskId, summary)
  })
}

/** Let a Bot coordinator inspect and update its own MCP server layer without touching shared
 * definitions or exposing stored credential values. Changes apply on the Bot's next turn. */
export function runBotMcpTool(s: Services, taskId: string, raw: unknown, readOnly = false) {
  const input =
    raw && typeof raw === 'object' && 'command' in raw
      ? decode(botMcpToolInputSchema, (raw as { command: unknown }).command)
      : decode(botMcpToolInputSchema, raw)
  const task = requireOwnBot(s, taskId)

  if (input.action === 'list') {
    return { mcpServers: summarizeMcpServers(s, task) }
  }
  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] bot_mcp.${input.action} requires write access.`)
  }

  const inherited = inheritedResources(s, task)
  const own = task.bot.resources ?? emptyBotResources()

  if (input.action === 'toggle') {
    if (!input.name || input.enabled === undefined)
      throw new HttpError(400, 'Provide name and enabled to toggle an MCP server.')
    const known =
      own.mcpServers.some((item) => item.name === input.name) ||
      inherited.mcpServers.some((item) => item.name === input.name)
    if (!known) throw new HttpError(404, `MCP server "${input.name}" not found on this Bot.`)
    const next = toggleBotResourceEnabled(inherited, own, 'mcp', input.name, input.enabled)
    commitResources(
      s,
      taskId,
      next,
      `Bot ${input.enabled ? 'enabled' : 'disabled'} MCP server ${input.name}`,
    )
    const updated = requireOwnBot(s, taskId)
    return {
      updated: input.name,
      enabled: input.enabled,
      appliesOnNextTurn: true,
      mcpServers: summarizeMcpServers(s, updated),
    }
  }

  if (input.action === 'upsert') {
    if (!input.server) throw new HttpError(400, 'Provide server to add or update an MCP server.')
    const existingOwn = own.mcpServers.find((item) => item.name === input.server!.name)
    const server = decode(mcpServerSchema, {
      ...input.server,
      enabled: input.server.enabled ?? existingOwn?.enabled ?? true,
      command: input.server.command ?? '',
      args: input.server.args ?? [],
      url: input.server.url ?? '',
      env: input.server.env ?? {},
      headerEnv: input.server.headerEnv ?? {},
      bearerTokenEnv: input.server.bearerTokenEnv ?? '',
      ...(existingOwn?.envValues ? { envValues: existingOwn.envValues } : {}),
      ...(existingOwn?.headerValues ? { headerValues: existingOwn.headerValues } : {}),
    })
    const next: BotResources = {
      ...own,
      mcpServers: [...own.mcpServers.filter((item) => item.name !== server.name), server],
      disabledMcpServers: own.disabledMcpServers.filter((entry) => entry !== server.name),
    }
    commitResources(s, taskId, next, `Bot updated MCP server ${server.name}`)
    const updated = requireOwnBot(s, taskId)
    return {
      updated: server.name,
      appliesOnNextTurn: true,
      mcpServers: summarizeMcpServers(s, updated),
    }
  }

  // action === 'remove'
  if (!input.name) throw new HttpError(400, 'Provide name to remove a Bot-owned MCP server.')
  if (!own.mcpServers.some((item) => item.name === input.name)) {
    if (inherited.mcpServers.some((item) => item.name === input.name)) {
      throw new HttpError(
        409,
        `MCP server "${input.name}" is inherited from shared settings. Use action="toggle" with enabled=false to disable it for this Bot.`,
      )
    }
    throw new HttpError(404, `MCP server "${input.name}" is not configured on this Bot.`)
  }
  const next: BotResources = {
    ...own,
    mcpServers: own.mcpServers.filter((item) => item.name !== input.name),
  }
  commitResources(s, taskId, next, `Bot removed MCP server ${input.name}`)
  const updated = requireOwnBot(s, taskId)
  return {
    removed: input.name,
    appliesOnNextTurn: true,
    mcpServers: summarizeMcpServers(s, updated),
  }
}
