import {
  resolveScopedSettings,
  scopeEditorDefaults,
  scopeEditorValue,
  sharedProjectKey,
  type Repository,
  type ResourceSettings,
  type RuntimeDefaults,
  type SettingsScope,
} from '@dovo/protocol'
import type { McpServer } from '@dovo/studio-core'

/** The save request for one settings layer. `before` lets the runtime reject a stale edit. */
export function scopedResourcesSave({
  defaults,
  scope,
  repository,
  organizationId,
  namedAgentId,
  resources,
}: {
  defaults: RuntimeDefaults | undefined
  scope: SettingsScope
  repository?: Repository
  organizationId?: string
  namedAgentId?: string
  resources: ResourceSettings
}) {
  const before = scopeEditorValue(defaults, repository, scope, organizationId)
  return {
    scope,
    repositoryId: repository?.id,
    organizationId,
    includeAgents: !!namedAgentId,
    projectKey: sharedProjectKey(repository),
    before,
    after: namedAgentId
      ? {
          ...before,
          agents: before.agents?.map((agent) =>
            agent.id === namedAgentId ? { ...agent, resources } : agent,
          ),
        }
      : { ...before, resources },
  }
}

export type ProjectScope = Extract<SettingsScope, 'project' | 'environment-project'>
const projectScopes: readonly ProjectScope[] = ['project', 'environment-project']

export type ProjectServer = {
  key: string
  repository: Repository
  scope: ProjectScope
  server: McpServer
  /** The project changes a server that it would otherwise inherit. */
  overrides: boolean
}

/** What the project uses when it does not change anything at this scope. */
export const inheritedProjectServers = (
  defaults: RuntimeDefaults | undefined,
  repository: Repository,
  scope: ProjectScope,
) =>
  resolveScopedSettings(scopeEditorDefaults(defaults), repository, scope).resources?.mcpServers ??
  []

/** Every MCP server that one project defines or changes. Clones of one project share a layer. */
export function projectMcpServers(
  defaults: RuntimeDefaults | undefined,
  repositories: readonly Repository[],
): ProjectServer[] {
  const shared = new Set<string>()
  return repositories
    .filter((repository) => repository.kind !== 'scratch')
    .flatMap((repository) =>
      projectScopes.flatMap((scope) => {
        const projectKey = scope === 'project' ? sharedProjectKey(repository) : undefined
        if (projectKey && shared.has(projectKey)) return []
        if (projectKey) shared.add(projectKey)
        const own = scopeEditorValue(defaults, repository, scope).resources?.mcpServers ?? []
        if (!own.length) return []
        const inherited = new Set(
          inheritedProjectServers(defaults, repository, scope).map((server) => server.name),
        )
        return own.map((server) => ({
          key: JSON.stringify([scope, repository.id, server.name]),
          repository,
          scope,
          server,
          overrides: inherited.has(server.name),
        }))
      }),
    )
}

/** A project change follows the project to every computer when its Git identity is known. */
export const projectOverrideScope = (
  repository: Repository,
  pageScope: 'global' | 'environment',
): ProjectScope =>
  pageScope === 'global' && sharedProjectKey(repository) ? 'project' : 'environment-project'

export function withProjectServer(
  defaults: RuntimeDefaults | undefined,
  repository: Repository,
  scope: ProjectScope,
  server: McpServer | null,
  previousName?: string,
): ResourceSettings {
  const current = scopeEditorValue(defaults, repository, scope).resources
  const servers = current?.mcpServers ?? []
  const replaced = new Set([previousName, server?.name])
  return {
    ...current,
    skills: current?.skills ?? [],
    mcpServers: [
      ...servers.filter((entry) => !replaced.has(entry.name)),
      ...(server ? [server] : []),
    ],
  }
}
