import {
  resolveTaskAgent,
  type BotAutoWakeContext,
  type BotWakeConnectorSummary,
  type BotWakeMcpSummary,
  type BotWakeSkillSummary,
  type TaskSummary,
} from '@dovo/protocol'
import type { WorkspaceStore } from '../../storage/workspace.js'
import type { McpGatewayStore } from '../../mcp-oauth/gateway.js'
import type { LocalConnectorManager } from '../../connectors/local-connector-runners.js'
import type { BotSuggestionStore } from '../../storage/bot-suggestions.js'
import type { HostResourceMonitor } from '../../diagnostics/host-resources.js'
import type { BotIntelligenceStore } from '../../runtime-bot-intelligence.js'

export interface BotAutoWakeContextDeps {
  store: WorkspaceStore
  mcpGateway?: McpGatewayStore
  localConnectors?: LocalConnectorManager
  botSuggestions?: BotSuggestionStore
  hostResources?: HostResourceMonitor
  botIntelligence?: BotIntelligenceStore
  preferences?: { get(): { enableMcpGateway?: boolean } }
}

/** Collect a Bot's connected MCP servers, enabled skills, local connectors, instructions,
 * learned proactive rules, and live host status (never exposing raw secrets). */
export function resolveBotAutoWakeContext(
  deps: BotAutoWakeContextDeps,
  botTask: TaskSummary,
): BotAutoWakeContext {
  const resources = deps.store.taskResources(botTask)
  const mcpServers: BotWakeMcpSummary[] = []
  const seenMcpNames = new Set<string>()

  for (const server of resources.mcpServers) {
    if (!server.enabled) continue
    const key = server.name.toLowerCase()
    if (seenMcpNames.has(key)) continue
    seenMcpNames.add(key)
    mcpServers.push({
      name: server.name,
      transport: server.transport,
      ...(server.transport === 'http' && server.url
        ? { target: server.url }
        : server.command
          ? { target: server.command }
          : {}),
    })
  }

  if (deps.mcpGateway && deps.preferences?.get().enableMcpGateway) {
    for (const gw of deps.mcpGateway.list()) {
      if (!gw.enabled) continue
      const key = gw.name.toLowerCase()
      if (seenMcpNames.has(key)) continue
      seenMcpNames.add(key)
      mcpServers.push({
        name: gw.name,
        transport: 'gateway',
        target: gw.upstreamUrl,
      })
    }
  }

  const skills: BotWakeSkillSummary[] = resources.skills
    .filter((skill) => skill.enabled)
    .map((skill) => ({
      name: skill.name,
      ...(skill.description ? { description: skill.description } : {}),
    }))

  const connectors: BotWakeConnectorSummary[] = (deps.localConnectors?.list(botTask.id) ?? [])
    .filter((conn) => conn.enabled)
    .map((conn) => ({
      kind: conn.kind,
      label: conn.label,
      ...(conn.target ? { target: conn.target } : {}),
    }))

  const storedLookAround = deps.botSuggestions?.getConfig(botTask.id)
  const worldStateHeader = deps.botIntelligence?.worldStateHeader(botTask.id)
  const proactiveRules = [
    ...(storedLookAround?.proactiveRules ?? botTask.bot?.lookAround?.proactiveRules ?? []).map(
      (rule) => rule.text,
    ),
    ...(worldStateHeader ? [`Working world state:\n${worldStateHeader}`] : []),
  ]

  const agent = resolveTaskAgent(botTask, deps.store.get().agents)
  const hostSample = deps.hostResources?.sample()

  return {
    botTitle: botTask.title,
    ...(botTask.bot?.role ? { role: botTask.bot.role } : {}),
    ...(botTask.bot?.responsibilities ? { responsibilities: botTask.bot.responsibilities } : {}),
    ...(agent?.instructions ? { instructions: agent.instructions } : {}),
    ...(botTask.bot?.lookAround?.focus ? { focus: botTask.bot.lookAround.focus } : {}),
    mcpServers,
    skills,
    connectors,
    ...(proactiveRules.length ? { proactiveRules } : {}),
    ...(hostSample
      ? {
          host: {
            pressure: hostSample.pressure,
            reasons: hostSample.reasons,
          },
        }
      : {}),
  }
}
