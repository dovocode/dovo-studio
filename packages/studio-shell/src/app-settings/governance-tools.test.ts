import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { CapabilityLease, EgressAuditEntry, EgressPolicy } from '@dovo/protocol'
import { appSettingsExtension } from '../app-extension'
import GovernanceToolsSettings from './governance-tools'
import { intervalOptions } from './governance/peer-sharing'
import { workingLeases } from './governance/permissions'

const at = (time: string) => `2026-12-29T${time}:00.000Z`
const answers = vi.hoisted((): Record<string, unknown> => ({}))
const studio = vi.hoisted(() => ({
  store: { connected: true, activeRuntimeId: 'here', snapshot: null as object | null },
  host: { settingsWindow: false, navigate: (_target: object) => {} },
  request: async (_path: string, _body: unknown): Promise<unknown> => ({}),
  /** What each enabled button runs, by its accessible name. */
  buttons: new Map<string, () => void>(),
}))

vi.mock('@dovo/studio-core', async (original) => {
  const { store } = studio
  return {
    ...(await original<typeof import('@dovo/studio-core')>()),
    useWorkspace: () => store,
    useWorkspaceSelector: (select: (value: typeof store) => unknown) => select(store),
    useStudioHost: () => studio.host,
    useConfirmation: () => async () => true,
  }
})
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({
    connected: true,
    request: studio.request,
    snapshot: {
      peerSyncSupported: true,
      egressProxySupported: true,
      workspace: { repositories: [], tasks: [] },
    },
    uiText: String,
  }),
  useFleetRead: (feature: string) => ({
    data: answers[feature],
    unavailable: '',
    error: '',
    loading: false,
    reload: () => {},
  }),
}))

vi.mock('@dovo/studio-ui', async (original) => {
  const ui = await original<typeof import('@dovo/studio-ui')>()
  return {
    ...ui,
    Button: (props: Parameters<typeof ui.Button>[0]) => {
      const name = props['aria-label'] ?? textOf(createElement('i', null, props.children))
      if (!props.disabled) studio.buttons.set(name, props.onClick as () => void)
      return createElement(ui.Button, props)
    },
  }
})
const textOf = (node: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(node).replace(/<[^>]+>/g, '')

beforeEach(() => {
  studio.store.connected = true
  studio.store.snapshot = null
  studio.host = { settingsWindow: false, navigate: () => {} }
  studio.buttons.clear()
})

const app = (id: string, versions: number[], smokeTestPassed = true) => ({
  id,
  name: `App ${id}`,
  status: 'running',
  activeVersion: versions.at(-1),
  previousVersion: versions.at(-2),
  migrations: [],
  versions: versions.map((version) => ({ version, smokeTestPassed })),
})
const render = (next: Record<string, unknown>) => {
  for (const key of Object.keys(answers)) delete answers[key]
  Object.assign(answers, next)
  return renderToStaticMarkup(createElement(GovernanceToolsSettings))
}
const lease = (id: string, changes: Partial<CapabilityLease> = {}) =>
  ({ id, label: `Lease ${id}`, expiresAt: '2999-01-01T00:00:00.000Z', ...changes }) as never

it('shows five closed sections, with a count only where something exists', () => {
  const html = render({
    'sovereign-apps': { apps: [app('one', [1]), app('two', [1, 2])] },
    'capability-leases': {
      leases: [lease('works'), lease('expired', { expiresAt: at('10:00') })],
    },
    'client-vaults': { vaults: [] },
  })
  const summaries = [...html.matchAll(/<summary[^>]*>.*?<span[^>]*>(.*?)<\/span>/g)]
  expect(summaries.map(([, title]) => title)).toEqual([
    'Local apps (2)',
    'Knowledge Brain',
    'Network &amp; vaults',
    'Peer sharing &amp; shared fixes',
    'Permissions &amp; approvals (1)',
  ])
  expect(html).not.toContain('<details open')
  expect(html).toContain('Lease works')
  expect(html).not.toContain('Lease expired')
})

it('names the version of a rollback, and offers none without a version that works', () => {
  const html = render({
    'sovereign-apps': {
      apps: [app('first', [1]), app('broken', [1, 2], false), app('ready', [1, 2])],
    },
  })
  expect(html.match(/Roll back to v/g)).toHaveLength(1)
  expect(html).toContain('Roll back to v1')
})

it('calls the strict mode an allowlist, because allowed domains still work', () => {
  const html = render({
    'egress-proxy': { policy: { mode: 'strict', allowLocalNetwork: true }, audit: [] },
  })
  expect(html).toContain('Default network mode')
  expect(html).not.toContain('Offline only')
})

it('keeps each searchable field on the page', () => {
  const html = render({
    'egress-proxy': { policy: { mode: 'off', allowLocalNetwork: true }, audit: [] },
    'peer-sync': {
      config: {
        enabled: false,
        intervalSeconds: 120,
        autoDiscoverPairedPeers: true,
        syncTactics: true,
        meshwareSubscriptions: [],
        updatedAt: at('10:00'),
      },
      running: false,
      totalRuns: 0,
      discoveredPeers: [],
    },
  }).replaceAll('&amp;', '&')
  const page = appSettingsExtension.views.find(({ id }) => id === 'governance-tools')
  const missing = page?.settingsFields?.filter(
    (field) => !html.includes(`data-setting-label="${field}"`),
  )
  expect(missing).toEqual([])
})

it('keeps a sync interval that another app saved', () => {
  expect(intervalOptions(120)).toEqual([30, 60, 120, 300, 900])
  expect(intervalOptions(45)).toEqual([30, 45, 60, 120, 300, 900])
})

it('counts only permissions that still work', () => {
  const leases = [
    lease('works', { expiresAt: at('12:00') }),
    lease('expired', { expiresAt: at('11:00') }),
    lease('revoked', { expiresAt: at('12:00'), revokedAt: at('10:00') }),
  ]
  expect(workingLeases(leases, Date.parse(at('11:00'))).map(({ id }) => id)).toEqual(['works'])
})

const summary = (html: string) =>
  /<ul aria-label="This computer now".*?<\/ul>/.exec(html)?.[0].replace(/<[^>]+>/g, ' ') ?? ''

it('sums up the connected computer, and opens the inbox for pending decisions', () => {
  const targets: object[] = []
  studio.host.navigate = (target) => targets.push(target)
  studio.store.snapshot = {
    pinnedSovereignApps: [{ id: 'one' }, { id: 'two' }],
    activeCapabilityLeaseCount: 0,
    pendingDecisionCount: 3,
  }
  expect(summary(render({})).replace(/\s+/g, ' ').trim()).toBe(
    'Pinned local apps 2 Active timed permissions 0 Pending decisions 3',
  )
  studio.buttons.get('Pending decisions 3')?.()
  expect(targets).toEqual([{ viewId: 'activity-inbox', entityId: 'needs-you' }])
})

it('makes pending decisions a link only when it has somewhere to go', () => {
  studio.store.snapshot = { pendingDecisionCount: 0 }
  render({})
  expect(studio.buttons.has('Pending decisions 0')).toBe(false)
  studio.store.snapshot = { pendingDecisionCount: 3 }
  studio.host.settingsWindow = true
  expect(summary(render({}))).toContain('Pending decisions')
  expect(studio.buttons.has('Pending decisions 3')).toBe(false)
})

it('leaves out what an older or offline computer does not report', () => {
  studio.store.snapshot = {}
  expect(summary(render({}))).toBe('')
  studio.store.snapshot = { pendingDecisionCount: 3 }
  expect(summary(render({}))).not.toContain('Pinned local apps')
  studio.store.connected = false
  expect(summary(render({}))).toBe('')
})

it('allows a blocked host without losing a domain that was approved meanwhile', async () => {
  const policy = {
    scopeId: 'default',
    scopeKind: 'sandbox',
    mode: 'allowlisted',
    allowedDomains: [],
    blockedDomains: [],
    allowLocalNetwork: true,
    credentialInjections: [],
    updatedAt: at('10:00'),
  } satisfies EgressPolicy
  const check = (host: string, decision: EgressAuditEntry['decision']) => ({
    id: host,
    host,
    decision,
    timestamp: at('10:00'),
  })
  const commands: Record<string, unknown>[] = []
  studio.request = async (_path, body) => {
    const { command } = body as { command: Record<string, unknown> }
    commands.push(command)
    return { policy: { ...policy, allowedDomains: ['approved-meanwhile.example'] } }
  }
  const html = render({
    'egress-proxy': {
      policy,
      audit: [check('api.example.com', 'prompted'), check('ok.example', 'allowed')],
    },
  })
  expect(html).toContain('Recent network checks (2)')
  expect(html.match(/>Allow</g)).toHaveLength(1)
  studio.buttons.get('Allow api.example.com')?.()
  await vi.waitFor(() => expect(commands).toHaveLength(2))
  expect(commands[0]).toMatchObject({ action: 'get_policy' })
  expect(commands[1]).toMatchObject({
    action: 'set_policy',
    mode: 'allowlisted',
    allowedDomains: ['approved-meanwhile.example', 'api.example.com'],
  })
})
