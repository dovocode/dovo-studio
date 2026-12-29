import { expect, it } from 'vite-plus/test'
import { pairingTimeLeft, sortClients } from './connected-clients-state'

it('counts down until the pairing code expires', () => {
  const expiresAt = '2026-12-29T12:05:00.000Z'
  const at = (time: string) => pairingTimeLeft(expiresAt, Date.parse(time))
  expect(at('2026-12-29T12:00:00.000Z')).toBe('5:00')
  expect(at('2026-12-29T12:00:55.500Z')).toBe('4:05')
  expect(at('2026-12-29T12:04:59.900Z')).toBe('0:01')
  expect(at('2026-12-29T12:05:00.000Z')).toBeUndefined()
  expect(pairingTimeLeft('not a date', 0)).toBeUndefined()
})

it('lists devices with access before revoked ones', () => {
  const device = (id: string, createdAt: string, revokedAt: string | null = null) => ({
    id,
    createdAt,
    revokedAt,
  })
  const sorted = sortClients([
    device('lost', '2026-01-01', '2026-02-01'),
    device('tablet', '2026-03-01'),
    device('phone', '2026-01-02'),
  ])
  expect(sorted.map(({ id }) => id)).toEqual(['phone', 'tablet', 'lost'])
})
