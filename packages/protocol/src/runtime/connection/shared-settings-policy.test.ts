import { expect, it } from 'vite-plus/test'
import { defaultTaskHarness, type TaskHarness } from '../../workspace.js'
import {
  preserveMachineOwnedAgentFields,
  preserveMachineOwnedMcpServerFields,
  sharedHarnessIssue,
  sharedSettingsIssue,
  stripMachineOwnedAgentFields,
  stripMachineOwnedMcpServerFields,
  stripMachineOwnedResources,
  stripMachineOwnedSkillFields,
} from './shared-settings-policy.js'
import { sharedSettingsVersions } from './shared-state-values.js'

const harness = defaultTaskHarness('codex')
it.each([
  { env: { TOKEN: 'private-value' } },
  { envSecrets: { TOKEN: { provider: 'onepassword', reference: 'op://vault/item/password' } } },
  { executablePath: '/home/user/codex' },
  { configDirectory: '/home/user/account' },
  { acpInstallationId: 'host-install' },
  { endpoint: '/usr/local/bin/agent' },
  { endpoint: '~/bin/agent' },
  { endpoint: './bin/agent' },
  { endpoint: '../agent' },
  { endpoint: 'bin/agent' },
  { endpoint: 'http://user:password@agent.local' },
  { endpoint: 'C:\\agent.exe' },
  { endpoint: '\\\\server\\agent.exe' },
] satisfies Partial<TaskHarness>[])(
  'rejects machine-owned launch settings before creating shared versions: %j',
  (local) => {
    const configured = { ...harness, ...local }
    expect(sharedHarnessIssue(configured)).toContain('one computer')
    for (const value of [
      { agents: [{ ...configured, id: 'agent', name: 'Agent' }] },
      { taskDefaults: { harness: configured } },
    ]) {
      expect(() =>
        sharedSettingsVersions([{ key: 'global', updatedAt: 1, changeId: 'edit', value }]),
      ).toThrow('one computer')
    }
  },
)
it('permits portable model choices, commands and host environment-variable names', () => {
  const portable = {
    ...harness,
    model: 'model',
    endpoint: 'codex',
    envSecrets: { TOKEN: { provider: 'environment' as const, reference: 'HOST_TOKEN' } },
  }
  expect(sharedHarnessIssue(portable)).toBeUndefined()
  expect(
    sharedSettingsIssue({
      taskDefaults: { harness: portable },
      taskBehavior: { settleMerged: true },
      prompts: [{ id: 'review', name: 'review', text: 'Review changes' }],
    }),
  ).toBeUndefined()
})

it('keeps LAN and VPN HTTP connections portable without embedded credentials', () => {
  for (const endpoint of [
    'http://agent.local:4096',
    'http://100.64.0.2:4096/path',
    'https://agent.example',
  ])
    expect(sharedHarnessIssue({ ...harness, provider: 'opencode', endpoint })).toBeUndefined()
  expect(sharedHarnessIssue({ ...harness, endpoint: 'http://' })).toBe(
    'Enter a valid HTTP(S) agent connection URL.',
  )
})

it('strips machine-owned fields for shared edits and preserves them when resolving shared overrides', () => {
  const local = {
    ...harness,
    id: 'builtin-codex',
    name: 'Codex',
    model: 'gpt-5',
    endpoint: '/usr/local/bin/codex',
    executablePath: '/opt/bin/codex',
    configDirectory: '/Users/dev/.codex',
    acpInstallationId: 'local-acp',
    env: { API_KEY: 'local-only' },
    envSecrets: {
      PORTABLE: { provider: 'environment' as const, reference: 'HOST_TOKEN' },
      VAULT: { provider: 'onepassword' as const, reference: 'op://vault/item/key' },
    },
  }
  const stripped = stripMachineOwnedAgentFields(local)
  expect(sharedHarnessIssue(stripped)).toBeUndefined()
  expect(stripped.executablePath).toBeUndefined()
  expect(stripped.configDirectory).toBeUndefined()
  expect(stripped.acpInstallationId).toBeUndefined()
  expect(stripped.env).toBeUndefined()
  expect(stripped.endpoint).toBe('')
  expect(stripped.envSecrets).toEqual({
    PORTABLE: { provider: 'environment', reference: 'HOST_TOKEN' },
  })
  expect(
    stripMachineOwnedAgentFields({ ...local, endpoint: 'http://agent.local:4096' }).endpoint,
  ).toBe('http://agent.local:4096')
  expect(
    stripMachineOwnedAgentFields({ ...local, endpoint: 'http://user:pass@agent.local:4096' })
      .endpoint,
  ).toBe('')
  const sharedOverride = {
    ...stripped,
    model: 'gpt-6',
    instructions: 'Shared project instructions',
  }
  const merged = preserveMachineOwnedAgentFields(local, sharedOverride)
  expect(merged).toMatchObject({
    model: 'gpt-6',
    instructions: 'Shared project instructions',
    executablePath: '/opt/bin/codex',
    configDirectory: '/Users/dev/.codex',
    acpInstallationId: 'local-acp',
    endpoint: '/usr/local/bin/codex',
    env: { API_KEY: 'local-only' },
    envSecrets: {
      PORTABLE: { provider: 'environment', reference: 'HOST_TOKEN' },
      VAULT: { provider: 'onepassword', reference: 'op://vault/item/key' },
    },
  })
})

it('strips machine-owned MCP credentials and skill paths for shared edits and preserves MCP credentials on resolution', () => {
  const localServer = {
    name: 'docs',
    enabled: true,
    transport: 'http' as const,
    command: '',
    args: [],
    url: 'https://docs.example/mcp',
    env: {},
    headerEnv: { 'X-Team': 'TEAM_KEY' },
    bearerTokenEnv: '',
    envValues: { LOCAL: 'secret-env' },
    headerValues: { Authorization: 'Bearer secret-header' },
  }
  const strippedServer = stripMachineOwnedMcpServerFields(localServer)
  expect(strippedServer.envValues).toBeUndefined()
  expect(strippedServer.headerValues).toBeUndefined()
  expect(strippedServer.headerEnv).toEqual({ 'X-Team': 'TEAM_KEY' })
  const sharedServer = { ...strippedServer, enabled: false }
  expect(preserveMachineOwnedMcpServerFields(localServer, sharedServer)).toMatchObject({
    enabled: false,
    envValues: { LOCAL: 'secret-env' },
    headerValues: { Authorization: 'Bearer secret-header' },
  })
  expect(
    preserveMachineOwnedMcpServerFields(localServer, {
      ...sharedServer,
      transport: 'stdio',
      command: 'npx',
    }).headerValues,
  ).toBeUndefined()
  const localSkill = {
    name: 'review',
    description: 'Review code',
    content: 'Check diffs',
    enabled: true,
    sourcePath: '/Users/dev/skills/review/SKILL.md',
  }
  expect(stripMachineOwnedSkillFields(localSkill).sourcePath).toBeUndefined()
  const strippedResources = stripMachineOwnedResources({
    mcpServers: [localServer],
    skills: [localSkill],
  })
  expect(sharedSettingsIssue({ resources: strippedResources })).toBeUndefined()
})
