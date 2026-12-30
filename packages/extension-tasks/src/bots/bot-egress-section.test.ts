import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { EgressAuditEntry, EgressPolicy } from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  allowDomain,
  domainRule,
  latestByHost,
  mayBeUnsaved,
  savedRules,
  type SavedRules,
} from './bot-egress-model'
import { BotEgressRules, BotEgressSection } from './bot-egress-section'

const fleet = vi.hoisted(() => ({ snapshot: {} as Record<string, boolean> }))
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (store: typeof fleet) => unknown) => select(fleet),
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({ snapshot: fleet.snapshot, connected: true }),
  useFleetRead: () => ({ unavailable: '', error: '', loading: true, reload: () => {} }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const policy = (updates: Partial<EgressPolicy> = {}): EgressPolicy => ({
  scopeId: 'bot-1',
  scopeKind: 'bot',
  mode: 'allowlisted',
  allowedDomains: [],
  blockedDomains: [],
  allowLocalNetwork: true,
  credentialInjections: [],
  updatedAt: '2026-12-29T10:00:00.000Z',
  ...updates,
})
const request = (host: string, minute = 0): EgressAuditEntry => ({
  id: `${host}-${minute}`,
  timestamp: `2026-12-29T10:0${minute}:00.000Z`,
  scopeId: 'bot-1',
  method: 'CONNECT',
  host,
  port: 443,
  protocol: 'https',
  decision: 'blocked',
  reason: 'Not allowed.',
})

it('leaves Bot settings unchanged on an older computer', () => {
  const render = () =>
    renderToStaticMarkup(createElement(BotEgressSection, { botId: 'bot-1', disabled: false }))
  fleet.snapshot = {}
  expect(render()).toBe('')
  fleet.snapshot = { egressProxySupported: true }
  expect(render()).toContain('Network rules')
})

describe('domain rules', () => {
  it('keeps only the host name of a pasted address', () => {
    expect(domainRule(' https://API.Example.com:8443/v1?q=1 ')).toBe('api.example.com')
    expect(domainRule('*.example.com')).toBe('*.example.com')
    expect(domainRule('100.64.0.10:3000')).toBe('100.64.0.10')
  })

  it('rejects text that no host can match', () => {
    for (const input of ['', '*', 'two words', 'example..com', 'https://'])
      expect(domainRule(input)).toBeUndefined()
  })
})

describe('one-click allow', () => {
  it('adds the host and removes its own block', () => {
    expect(
      allowDomain(policy({ blockedDomains: ['api.example.com', 'ads.test'] }), 'API.example.com'),
    ).toEqual({
      kind: 'change',
      allowedDomains: ['api.example.com'],
      blockedDomains: ['ads.test'],
    })
  })

  it('names a broader block, because allowing the host alone would not work', () => {
    expect(allowDomain(policy({ blockedDomains: ['*.example.com'] }), 'api.example.com')).toEqual({
      kind: 'blocked-by',
      rule: '*.example.com',
    })
  })

  it('offers nothing for a host that already connects', () => {
    expect(allowDomain(policy({ allowedDomains: ['example.com'] }), 'api.example.com').kind).toBe(
      'allowed',
    )
    expect(allowDomain(policy(), '100.64.0.10').kind).toBe('allowed')
    expect(allowDomain(policy({ allowLocalNetwork: false }), '100.64.0.10').kind).toBe('change')
  })
})

it('lists each host once, with its newest request', () => {
  const list = latestByHost([request('a.test', 1), request('b.test', 2), request('A.test', 3)])
  expect(list.map(({ id }) => id)).toEqual(['A.test-3', 'b.test-2'])
})

it('separates the computer default from rules that someone changed', () => {
  expect(mayBeUnsaved(policy({ mode: 'strict' }), [])).toBe(true)
  expect(mayBeUnsaved(policy({ mode: 'strict' }), [request('a.test')])).toBe(false)
  expect(mayBeUnsaved(policy({ mode: 'off' }), [])).toBe(false)
})

it('asks for a restart until the running Bot computer can follow the saved rules', () => {
  const snapshot = { pendingDecisionCount: 0 }
  const saved = policy({ mode: 'allowlisted', allowedDomains: ['example.com'] })
  expect(savedRules({ policy: saved, audit: [], snapshot })).toBe('applied')

  const first = savedRules({ policy: policy({ mode: 'strict' }), audit: [], snapshot })
  expect(first).toBe('needs-restart')
  expect(savedRules({ previous: first, policy: saved, audit: [], snapshot })).toBe('needs-restart')

  expect(savedRules({ policy: saved, audit: [], snapshot: {} })).toBe('needs-restart')
})

describe('bot network rules', () => {
  const render = (value: EgressPolicy, audit: EgressAuditEntry[] = [], saved?: SavedRules) =>
    renderToStaticMarkup(
      createElement(BotEgressRules, {
        data: { policy: value, audit },
        saved,
        disabled: false,
        onChange: () => {},
      }),
    )

  it('says that allowed domains stay reachable in offline mode', () => {
    expect(render(policy({ mode: 'strict', allowedDomains: ['example.com'] }))).toContain(
      'Allowed domains still connect.',
    )
    expect(render(policy({ mode: 'strict' }))).toContain('No internet site connects.')
  })

  it('offers to allow a blocked host and explains a broader block', () => {
    const html = render(policy({ blockedDomains: ['ads.test'] }), [
      request('api.example.com'),
      request('x.ads.test'),
    ])
    expect(html.match(/Allow domain</g)).toHaveLength(1)
    expect(html).toContain('Blocked by ads.test. Remove that rule first.')
  })

  it('does not claim that unsaved defaults are active', () => {
    expect(render(policy({ mode: 'strict' }))).toContain('Save these rules')
    expect(render(policy({ mode: 'strict' }), [], 'applied')).not.toContain('Save these rules')
  })

  it('says whether saved rules already apply', () => {
    expect(render(policy(), [], 'applied')).toContain('Rules saved and applied.')
    expect(render(policy(), [], 'needs-restart')).toContain('Restart the Bot computer')
  })
})
