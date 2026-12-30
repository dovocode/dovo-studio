import type { CapabilityLease } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { activeLeases } from './computer-rules'

it('lists only permissions that still work', () => {
  const lease = (id: string, updates: Partial<CapabilityLease> = {}) =>
    ({ id, expiresAt: '2026-12-29T11:00:00.000Z', ...updates }) as CapabilityLease
  const leases = [
    lease('active'),
    lease('revoked', { revokedAt: '2026-12-29T10:10:00.000Z' }),
    lease('expired', { expiresAt: '2026-12-29T10:30:00.000Z' }),
  ]
  expect(activeLeases(leases, Date.parse('2026-12-29T10:30:00.000Z')).map(({ id }) => id)).toEqual([
    'active',
  ])
})
