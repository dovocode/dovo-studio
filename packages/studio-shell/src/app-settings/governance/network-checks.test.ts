import { describe, expect, it } from 'vite-plus/test'
import type { EgressAuditEntry, EgressPolicy } from '@dovo/protocol'
import { allowHost, latestChecks } from './network-checks'

const policy = (changes: Partial<EgressPolicy> = {}): EgressPolicy => ({
  scopeId: 'default',
  scopeKind: 'sandbox',
  mode: 'strict',
  allowedDomains: ['approved.example'],
  blockedDomains: [],
  allowLocalNetwork: true,
  credentialInjections: [],
  updatedAt: '2026-12-29T10:00:00.000Z',
  ...changes,
})

describe('allowing a host', () => {
  it('adds the host and keeps every domain that the policy already allows', () => {
    expect(allowHost(policy(), 'API.example.com')).toEqual({
      kind: 'change',
      allowedDomains: ['approved.example', 'api.example.com'],
      blockedDomains: [],
    })
  })

  it('changes nothing for a host that the policy allows by now', () => {
    expect(allowHost(policy(), 'cdn.approved.example')).toEqual({ kind: 'allowed' })
    expect(allowHost(policy({ mode: 'off' }), 'api.example.com')).toEqual({ kind: 'allowed' })
    expect(allowHost(policy(), '100.64.0.10')).toEqual({ kind: 'allowed' })
  })

  it('removes the block of that host, but never a wider rule', () => {
    expect(
      allowHost(policy({ blockedDomains: ['api.example.com', 'ads.test'] }), 'api.example.com'),
    ).toMatchObject({ kind: 'change', blockedDomains: ['ads.test'] })
    expect(allowHost(policy({ blockedDomains: ['*.example.com'] }), 'api.example.com')).toEqual({
      kind: 'blocked-by',
      rule: '*.example.com',
    })
  })
})

it('shows the ten newest checks first', () => {
  const audit = Array.from(
    { length: 12 },
    (_, minute) =>
      ({
        id: `check-${minute}`,
        timestamp: `2026-12-29T10:${String(minute).padStart(2, '0')}:00.000Z`,
      }) as EgressAuditEntry,
  )
  const shown = latestChecks(audit).map(({ id }) => id)
  expect(shown).toHaveLength(10)
  expect(shown.slice(0, 2)).toEqual(['check-11', 'check-10'])
  expect(audit[0]?.id).toBe('check-0')
})
