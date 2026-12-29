import type { McpServer } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import {
  mcpServerGroups,
  oauthTargets,
  providerAccountGroups,
  type FleetComputer,
} from './fleet-connections'

const server = (name: string, extra: Partial<McpServer> = {}): McpServer => ({
  name,
  enabled: true,
  transport: 'http',
  command: '',
  args: [],
  url: `https://${name}.example/mcp`,
  env: {},
  bearerTokenEnv: '',
  headerEnv: {},
  ...extra,
})
const account = (id: string, label: string) => ({ id, label, subscription: 'Max' })
const computer = (
  id: string,
  {
    accounts = [],
    servers = [],
    connected = true,
  }: {
    accounts?: { provider: 'claude' | 'codex'; account?: ReturnType<typeof account> }[]
    servers?: McpServer[]
    connected?: boolean
  },
): FleetComputer =>
  ({
    profile: { id, name: id, connection: { address: `http://${id}`, token: 'test' } },
    connected,
    snapshot: {
      runtimeIcon: 'server',
      defaults: {
        scopedSettings: {
          environment: { resources: { mcpServers: servers, skills: [], hooks: [] } },
          shared: [],
        },
      },
      workspace: { planLimits: accounts },
    },
  }) as unknown as FleetComputer

it('shows one Claude account and one GitHub server for two computers', () => {
  const github = server('github')
  const shared = { provider: 'claude' as const, account: account('hash', 'me@example.com') }
  const fleet = [
    // Every limit window repeats the account.
    computer('mac', { accounts: [shared, shared], servers: [github] }),
    computer('linux', { accounts: [shared], servers: [{ ...github, enabled: false }] }),
  ]
  expect(providerAccountGroups(fleet)).toMatchObject([
    {
      provider: 'claude',
      label: 'me@example.com',
      computers: [
        { id: 'mac', state: 'active', icon: 'server' },
        { id: 'linux', state: 'active' },
      ],
    },
  ])
  expect(mcpServerGroups(fleet, {})).toMatchObject([
    {
      name: 'github',
      detail: 'github.example',
      computers: [
        { id: 'mac', state: 'active' },
        { id: 'linux', state: 'off' },
      ],
    },
  ])
})

it('keeps different accounts apart and marks computers without a sign-in', () => {
  const groups = providerAccountGroups([
    computer('mac', { accounts: [{ provider: 'claude', account: account('a', 'work') }] }),
    computer('linux', { accounts: [{ provider: 'claude', account: account('b', 'home') }] }),
    computer('server', { accounts: [{ provider: 'claude' }] }),
    computer('away', { accounts: [], connected: false }),
  ])
  expect(
    groups.map(({ label, computers }) => [
      label,
      computers.map(({ id, state }) => `${id} ${state}`),
    ]),
  ).toEqual([
    ['home', ['linux active', 'server unknown', 'away offline']],
    ['work', ['mac active', 'server unknown', 'away offline']],
  ])
})

it('shows where an OAuth server needs a sign-in', () => {
  const linear = server('linear', { oauth: {} })
  const fleet = ['mac', 'linux', 'old'].map((id) => computer(id, { servers: [linear] }))
  expect(oauthTargets(fleet[0]!)).toEqual([{ name: 'linear', url: linear.url }])
  const [group] = mcpServerGroups(fleet, {
    mac: [{ name: 'linear', url: linear.url, state: 'connected' }],
    linux: [{ name: 'linear', url: linear.url, state: 'expired' }],
  })
  expect(group?.computers.map(({ state }) => state)).toEqual(['active', 'sign-in', 'unknown'])
})

it('does not merge two endpoints with one name and never shows credentials', () => {
  const groups = mcpServerGroups(
    [
      computer('mac', {
        servers: [server('files', { url: 'https://user:secret@files.example/mcp?token=secret' })],
      }),
      computer('linux', {
        servers: [
          server('files', {
            transport: 'stdio',
            command: '/opt/bin/files',
            args: ['--key=secret'],
          }),
        ],
      }),
    ],
    {},
  )
  expect(groups.map(({ detail }) => detail)).toEqual(['files.example', 'files'])
  expect(groups.map(({ detail, name }) => detail + name).join()).not.toContain('secret')
})
