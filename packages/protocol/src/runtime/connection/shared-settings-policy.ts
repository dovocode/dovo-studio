import type { ManagedSkill, McpServer, ResourceSettings } from '../../shared/resources.js'
import type { ScopedSettingsValue, TaskHarness } from '../../workspace.js'

/** True when an agent endpoint refers to a local filesystem path rather than a bare command or URL. */
export function isLocalEndpointPath(endpoint: string): boolean {
  const trimmed = endpoint.trim()
  return !!trimmed && !/^https?:\/\//i.test(trimmed) && /[/\\]|^~|^[A-Za-z]:/.test(trimmed)
}

/** True when an HTTP(S) endpoint embeds credentials that belong to one computer. */
export function hasEndpointCredentials(endpoint: string): boolean {
  const trimmed = endpoint.trim()
  if (!/^https?:\/\//i.test(trimmed)) return false
  try {
    const url = new URL(trimmed)
    return !!(url.username || url.password)
  } catch {
    return false
  }
}

/** Remove computer-only literal credentials from an MCP server before editing at a shared scope. */
export function stripMachineOwnedMcpServerFields(server: McpServer): McpServer {
  return {
    ...server,
    envValues: undefined,
    headerValues: undefined,
  }
}

/** Keep a computer's literal MCP credentials when a shared project override updates the same server. */
export function preserveMachineOwnedMcpServerFields(base: McpServer, shared: McpServer): McpServer {
  if (base.transport !== shared.transport) return shared
  return {
    ...shared,
    envValues: Object.keys(shared.envValues ?? {}).length ? shared.envValues : base.envValues,
    headerValues: Object.keys(shared.headerValues ?? {}).length
      ? shared.headerValues
      : base.headerValues,
  }
}

/** Remove local filesystem skill bundle path so a shared scope edit stays portable. */
export function stripMachineOwnedSkillFields(skill: ManagedSkill): ManagedSkill {
  return skill.sourcePath ? { ...skill, sourcePath: undefined } : skill
}

/** Remove computer-owned credential literals and local skill paths from inherited resources. */
export function stripMachineOwnedResources(resources: ResourceSettings): ResourceSettings {
  return {
    ...resources,
    mcpServers: resources.mcpServers.map(stripMachineOwnedMcpServerFields),
    skills: resources.skills.map(stripMachineOwnedSkillFields),
  }
}

/** Remove computer-owned launch fields so a shared scope editor starts from a portable baseline. */
export function stripMachineOwnedAgentFields<T extends TaskHarness>(agent: T): T {
  const portableSecrets = Object.fromEntries(
    Object.entries(agent.envSecrets ?? {}).filter(
      ([, reference]) => reference.provider === 'environment',
    ),
  )
  const endpoint =
    isLocalEndpointPath(agent.endpoint) || hasEndpointCredentials(agent.endpoint)
      ? ''
      : agent.endpoint
  const resources =
    'resources' in agent && agent.resources
      ? stripMachineOwnedResources(agent.resources as ResourceSettings)
      : undefined
  return {
    ...agent,
    env: undefined,
    envSecrets: Object.keys(portableSecrets).length ? portableSecrets : undefined,
    executablePath: undefined,
    configDirectory: undefined,
    acpInstallationId: undefined,
    endpoint,
    ...('resources' in agent ? { resources } : {}),
  }
}

/**
 * Shared project overrides cannot carry computer-owned launch settings. When a shared project
 * profile or default harness overrides a computer setting of the same provider, keep that
 * computer's local launch settings (paths, config directory, env, secrets, ACP installation).
 */
export function preserveMachineOwnedAgentFields<T extends TaskHarness>(base: T, shared: T): T {
  if (base.provider !== shared.provider) return shared
  const mergedSecrets =
    base.envSecrets || shared.envSecrets ? { ...base.envSecrets, ...shared.envSecrets } : undefined
  const keepLocalEndpoint =
    !shared.endpoint.trim() &&
    (isLocalEndpointPath(base.endpoint) || hasEndpointCredentials(base.endpoint))
  return {
    ...shared,
    env: Object.keys(shared.env ?? {}).length ? shared.env : base.env,
    envSecrets: mergedSecrets && Object.keys(mergedSecrets).length ? mergedSecrets : undefined,
    executablePath: shared.executablePath || base.executablePath,
    configDirectory: shared.configDirectory || base.configDirectory,
    acpInstallationId: shared.acpInstallationId || base.acpInstallationId,
    endpoint: keepLocalEndpoint ? base.endpoint : shared.endpoint,
  }
}

/** Shared defaults are portable choices. Credentials and local installations keep their owner. */
export function sharedHarnessIssue(harness: TaskHarness): string | undefined {
  if (
    Object.keys(harness.env ?? {}).length ||
    Object.values(harness.envSecrets ?? {}).some(
      (reference) => reference.provider !== 'environment',
    )
  )
    return 'Agent environment values and secret references belong to one computer. Use a computer-specific setting.'
  if (harness.acpInstallationId || harness.executablePath || harness.configDirectory)
    return 'Agent installations and local paths belong to one computer. Use a computer-specific setting.'
  const endpoint = harness.endpoint.trim()
  if (/^https?:\/\//i.test(endpoint)) {
    let url: URL
    try {
      url = new URL(endpoint)
    } catch {
      return 'Enter a valid HTTP(S) agent connection URL.'
    }
    if (url.username || url.password)
      return 'Agent connection credentials belong to one computer. Use a computer-specific setting.'
  } else if (isLocalEndpointPath(endpoint))
    return 'Agent executable paths belong to one computer. Use a computer-specific setting.'
}

export function sharedSettingsIssue(value: ScopedSettingsValue): string | undefined {
  const harnesses = [
    ...(value.agents ?? []),
    ...(value.taskDefaults?.harness ? [value.taskDefaults.harness] : []),
  ]
  for (const harness of harnesses) {
    const issue = sharedHarnessIssue(harness)
    if (issue) return issue
  }
  const resources = [value.resources, ...(value.agents ?? []).map((agent) => agent.resources)]
  for (const resource of resources) {
    if (
      resource?.mcpServers.some(
        (server) =>
          Object.keys(server.envValues ?? {}).length ||
          Object.keys(server.headerValues ?? {}).length,
      )
    )
      return 'Shared MCP settings must reference environment variables. Keep literal credentials in computer-specific settings.'
    if (resource?.skills.some((skill) => skill.sourcePath))
      return 'Local skill files belong to one computer. Use a computer-specific setting.'
  }
}
