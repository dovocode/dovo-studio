const now = Date.parse('2026-01-01T12:00:00Z')
const lease = {
  id: 'desktop',
  label: 'Desktop checks',
  scope: {
    pathGlobs: ['apps/desktop/**'],
    commandPrefixes: ['pnpm test', 'git'],
    maxRiskTier: 'high',
  },
  createdAt: '2026-01-01T11:00:00Z',
  expiresAt: '2026-01-01T13:00:00Z',
  usageCount: 0,
}
const policy = {
  scopeId: 'offline',
  scopeKind: 'sandbox',
  mode: 'strict',
  allowedDomains: ['example.org'],
  blockedDomains: ['send.example.org'],
  allowLocalNetwork: true,
  credentialInjections: [],
  updatedAt: new Date(now).toISOString(),
}
const app = {
  activeVersion: 4,
  previousVersion: 2,
  versions: [2, 4].map((version) => ({ version, smokeTestPassed: true })),
  migrations: [3, 5, 2, 4].map((version) => ({ version, downSql: 'DROP TABLE v' + version })),
}
const program = {
  status: 'active',
  charter: {
    paused: false,
    humanGates: ['deploy', 'merge', 'external_send', 'secret_change', 'billing'],
    dailySpendCapUsd: 10,
    dailyRetryCap: 2,
  },
  spendTodayUsd: 9,
  retriesToday: 2,
}
const client = { id: 'client', strictIsolation: true }
const other = { id: 'other', strictIsolation: false }

export const governanceFixtures = [
  ...Object.entries({
    directory: [{ kind: 'file_edit', path: 'apps/desktop/src/a.ts' }, true, 'low'],
    'adjacent-directory': [{ kind: 'file_edit', path: 'apps/desktop-old/a.ts' }, false, 'low'],
    'sensitive-path': [{ kind: 'file_edit', path: 'apps/desktop/.env' }, false, 'high'],
    'command-argument': [{ kind: 'command', command: 'pnpm test src' }, true, 'low'],
    'prefix-boundary': [{ kind: 'command', command: 'pnpm testing' }, false, 'medium'],
    'high-risk-command': [{ kind: 'command', command: 'git push origin main' }, false, 'high'],
  }).map(([name, [request, allowed, riskTier]]) => ({
    id: 'lease/' + name,
    task: 'lease',
    input: [[lease], request, now],
    expected: { allowed, riskTier },
  })),
  ...[
    ['lan', '192.168.10.5', 'allowed'],
    ['tailscale', 'build.team.ts.net', 'allowed'],
    ['netbird', 'dev.netbird.cloud', 'allowed'],
    ['vpn-upper-bound', '100.127.255.254', 'allowed'],
    ['outside-vpn', '100.128.0.1', 'blocked'],
    ['allowed-domain', 'api.example.org', 'allowed'],
    ['prompt-injection-subdomain', 'upload.send.example.org', 'blocked'],
  ].map(([name, host, decision]) => ({
    id: 'egress/' + name,
    task: 'egress',
    input: [policy, { host, protocol: 'http' }],
    expected: { decision, protocol: 'http' },
  })),
  {
    id: 'capsule/mixed-case-and-embedded-bearer',
    task: 'redactHeaders',
    input: [
      {
        AUTHORIZATION: 'Basic sample',
        Cookie: 'sample=1',
        'Set-Cookie': 'example=2',
        ' x-Api-Key ': 'fixture',
        'X-Debug': 'forward Bearer sample',
        'Content-Type': 'text/plain',
      },
    ],
    expected: {
      headers: {
        AUTHORIZATION: '[REDACTED]',
        Cookie: '[REDACTED]',
        'Set-Cookie': '[REDACTED]',
        ' x-Api-Key ': '[REDACTED]',
        'X-Debug': '[REDACTED]',
        'Content-Type': 'text/plain',
      },
      redactedCount: 5,
    },
  },
  ...[
    ['two', ['E1', 'E1'], false],
    ['third', ['E2', 'E1', ' E1 ', 'E1'], true],
    ['interrupted', ['E1', 'E1', 'E2', 'E1'], false],
    ['cleared', ['E1', 'E1', 'E1', 'E2'], false],
    ['empty', ['', ' ', ''], false],
  ].map(([name, signatures, expected]) => ({
    id: 'loop/' + name,
    task: 'loop',
    input: [signatures],
    expected,
  })),
  {
    id: 'rollback/reverse-only-applied',
    task: 'rollback',
    input: [app],
    expected: { target: 2, steps: [4, 3] },
  },
  {
    id: 'rollback/missing-history',
    task: 'rollback',
    input: [{ ...app, previousVersion: 1 }],
    expected: null,
  },
  {
    id: 'rollback/non-earlier',
    task: 'rollback',
    input: [{ ...app, previousVersion: 4 }],
    expected: null,
  },
  ...program.charter.humanGates.map((actionKind) => ({
    id: 'charter/' + actionKind,
    task: 'mission',
    input: [program, { actionKind, estimatedSpendUsd: 0 }],
    expected: 'require_human_approval',
  })),
  ...[
    ['at-cap', 'active', 1, false, 'allow'],
    ['over-cap', 'active', 1.01, false, 'halt_budget'],
    ['retry-cap', 'active', 0, true, 'halt_budget'],
    ['paused', 'paused', 0, false, 'blocked_paused'],
    ['killed', 'killed', 0, false, 'blocked_paused'],
  ].map(([name, status, estimatedSpendUsd, isRetry, expected]) => ({
    id: 'mission/' + name,
    task: 'mission',
    input: [
      { ...program, status },
      { actionKind: 'autonomous_step', estimatedSpendUsd, isRetry },
    ],
    expected,
  })),
  ...Object.entries({
    same: [client, { ...client }, true],
    outbound: [client, other, false],
    inbound: [other, client, false],
    'unscoped-source': [undefined, client, false],
    'unscoped-target': [client, undefined, false],
    shared: [other, { id: 'shared', strictIsolation: false }, true],
  }).map(([name, [source, target, expected]]) => ({
    id: 'vault/' + name,
    task: 'vault',
    input: [source, target],
    expected,
  })),
]
