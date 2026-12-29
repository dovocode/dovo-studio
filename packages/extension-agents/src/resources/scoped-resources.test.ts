import { describe, expect, it } from 'vite-plus/test'
import type { Repository, RuntimeDefaults } from '@dovo/protocol'
import type { McpServer } from '@dovo/studio-core'
import {
  projectMcpServers,
  projectOverrideScope,
  scopedResourcesSave,
  withProjectServer,
} from './scoped-resources'

const server = (name: string, changes: Partial<McpServer> = {}): McpServer => ({
  name,
  enabled: true,
  transport: 'stdio',
  command: 'npx',
  args: [],
  url: '',
  env: {},
  headerEnv: {},
  bearerTokenEnv: '',
  ...changes,
})
const repository = (id: string, changes: Partial<Repository> = {}): Repository => ({
  id,
  name: id,
  path: `/${id}`,
  branch: 'main',
  ...changes,
})
const globalSearch = server('search', { env: { API_KEY: 'SHARED_KEY' } })
const defaults = (projects: { id: string; servers: McpServer[] }[] = []) =>
  ({
    scopedSettings: {
      environment: {},
      shared: [
        { key: 'global', value: { resources: { mcpServers: [globalSearch], skills: [] } } },
        ...projects.map(({ id, servers }) => ({
          key: `project:${id}`,
          value: { resources: { mcpServers: servers, skills: [] } },
        })),
      ],
    },
  }) as unknown as RuntimeDefaults
const appA = repository('app-a', { gitIdentity: 'github.com/acme/a' })
const appB = repository('app-b', { gitIdentity: 'github.com/acme/b' })

describe('project MCP servers', () => {
  it('changes one project and leaves the other on the global server', () => {
    const scope = projectOverrideScope(appA, 'global')
    const changed = server('search', { env: { API_KEY: 'PROJECT_A_KEY' } })
    const save = scopedResourcesSave({
      defaults: defaults(),
      scope,
      repository: appA,
      resources: withProjectServer(defaults(), appA, scope, changed),
    })
    expect(save).toMatchObject({
      scope: 'project',
      projectKey: 'project:github.com/acme/a',
      after: { resources: { mcpServers: [{ env: { API_KEY: 'PROJECT_A_KEY' } }] } },
    })
    const saved = defaults([
      { id: 'github.com/acme/a', servers: save.after.resources?.mcpServers ?? [] },
    ])
    expect(projectMcpServers(saved, [appA, appB])).toMatchObject([
      { repository: { id: 'app-a' }, scope: 'project', overrides: true },
    ])
  })
  it('lists a shared project once when the computer has two clones', () => {
    const clone = { ...appA, id: 'app-a-copy' }
    const saved = defaults([{ id: 'github.com/acme/a', servers: [server('docs')] }])
    expect(projectMcpServers(saved, [appA, clone])).toMatchObject([
      { repository: { id: 'app-a' }, server: { name: 'docs' }, overrides: false },
    ])
  })
  it('keeps a change on this computer when the project has no Git identity', () => {
    const local = repository('notes', {
      resources: { mcpServers: [server('docs')], skills: [] },
    })
    expect(projectOverrideScope(local, 'global')).toBe('environment-project')
    expect(projectOverrideScope(appA, 'environment')).toBe('environment-project')
    expect(projectMcpServers(defaults(), [local])).toMatchObject([
      { scope: 'environment-project', server: { name: 'docs' } },
    ])
  })
  it('renames in place and resets to the inherited server', () => {
    const saved = defaults([
      { id: 'github.com/acme/a', servers: [server('search'), server('docs')] },
    ])
    const names = (next: McpServer | null, previous: string) =>
      withProjectServer(saved, appA, 'project', next, previous).mcpServers.map((s) => s.name)
    expect(names(server('manuals'), 'docs')).toEqual(['search', 'manuals'])
    expect(names(null, 'search')).toEqual(['docs'])
  })
})
