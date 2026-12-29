import {
  resourceScopeChoices,
  runtimeComputerName,
  type McpOAuthStatus,
  type McpServer,
  type PlanLimit,
  type RuntimeIcon,
  type RuntimeOverview,
} from '@dovo/protocol'

export type PresenceState = 'active' | 'off' | 'sign-in' | 'unknown' | 'offline'
export type ComputerPresence = {
  id: string
  name: string
  icon?: RuntimeIcon
  state: PresenceState
}
export type ProviderAccountGroup = {
  key: string
  provider: PlanLimit['provider']
  label: string
  subscription?: string
  computers: ComputerPresence[]
}
export type McpServerGroup = {
  key: string
  name: string
  detail: string
  computers: ComputerPresence[]
}

export type FleetComputer = Pick<RuntimeOverview, 'profile' | 'snapshot' | 'connected'>
type OAuthTarget = Pick<McpOAuthStatus, 'name' | 'url'>

const presence = (entry: FleetComputer, state: PresenceState): ComputerPresence => ({
  id: entry.profile.id,
  name: runtimeComputerName(entry),
  icon: entry.snapshot?.runtimeIcon,
  state: entry.connected ? state : 'offline',
})

/** Each signed-in account once. Computers report the same account ID for the same sign-in, so an
 * account without an ID is never merged with another one. */
export function providerAccountGroups(fleet: readonly FleetComputer[]): ProviderAccountGroup[] {
  const groups = new Map<string, ProviderAccountGroup>()
  const signedIn = new Set<string>()
  for (const entry of fleet)
    for (const { provider, account } of entry.snapshot?.workspace.planLimits ?? []) {
      const id = account?.id.trim()
      if (!account || !id) continue
      signedIn.add(`${entry.profile.id}:${provider}`)
      const key = `${provider}:${id}`
      const group = groups.get(key) ?? {
        key,
        provider,
        label: account.label,
        subscription: account.subscription,
        computers: [],
      }
      if (!group.computers.some((computer) => computer.id === entry.profile.id))
        group.computers.push(presence(entry, 'active'))
      groups.set(key, group)
    }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      computers: [
        ...group.computers,
        ...fleet
          .filter(
            (entry) => entry.snapshot && !signedIn.has(`${entry.profile.id}:${group.provider}`),
          )
          .map((entry) => presence(entry, 'unknown')),
      ],
    }))
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.label.localeCompare(b.label))
}

/** Servers that a computer uses for every project. Its own server replaces a shared one with the
 * same name. */
export function computerMcpServers({ snapshot }: FleetComputer): McpServer[] {
  if (!snapshot) return []
  const servers = new Map<string, McpServer>()
  for (const choice of resourceScopeChoices(snapshot.defaults, { repositories: [], agents: [] }))
    if (choice.scope === 'global' || choice.scope === 'environment')
      for (const server of choice.item.resources?.mcpServers ?? []) servers.set(server.name, server)
  return [...servers.values()]
}

export const oauthTargets = (entry: FleetComputer): OAuthTarget[] =>
  computerMcpServers(entry)
    .filter((server) => server.enabled && server.oauth && server.url)
    .map(({ name, url }) => ({ name, url }))

/** Each MCP server once. Two servers are the same when they have one name and one endpoint. */
export function mcpServerGroups(
  fleet: readonly FleetComputer[],
  signIns: Readonly<Record<string, readonly Pick<McpOAuthStatus, 'name' | 'url' | 'state'>[]>>,
): McpServerGroup[] {
  const groups = new Map<string, McpServerGroup>()
  for (const entry of fleet)
    for (const server of computerMcpServers(entry)) {
      const endpoint =
        server.transport === 'http' ? server.url : [server.command, ...server.args].join(' ')
      const key = JSON.stringify([server.name, server.transport, endpoint])
      const group = groups.get(key) ?? {
        key,
        name: server.name,
        detail: publicEndpoint(server),
        computers: [],
      }
      const signIn = signIns[entry.profile.id]?.find(
        ({ name, url }) => name === server.name && url === server.url,
      )
      group.computers.push(
        presence(
          entry,
          !server.enabled
            ? 'off'
            : !server.oauth
              ? 'active'
              : !signIn
                ? 'unknown'
                : signIn.state === 'connected'
                  ? 'active'
                  : 'sign-in',
        ),
      )
      groups.set(key, group)
    }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Addresses and arguments can hold tokens, so only the host or the program name is shown. */
function publicEndpoint(server: McpServer) {
  if (server.transport === 'stdio') return server.command.split(/[\\/]/).at(-1) ?? ''
  return /^https?:\/\/(?:[^/?#]*@)?([^/?#]+)/i.exec(server.url)?.[1] ?? ''
}
