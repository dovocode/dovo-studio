import { expect, it } from 'vite-plus/test'
import {
  lockedSession,
  lockedSessionLabel,
  mayHoldLockedSession,
  panicRelockMessage,
} from './locked-use'

type Status = Parameters<typeof lockedSession>[0]
const status = (grant: Status['lockedUse']['grant'], running = false) =>
  ({ lockedUse: { grant }, privateDesktop: { running } }) as Status
const task = (state: 'active' | 'revoked') => ({ taskId: 'fix', state, updatedAt: 1 })

it('reads the grant only when a supported computer is in use', () => {
  expect(mayHoldLockedSession(undefined)).toBe(false)
  expect(mayHoldLockedSession({ computerUseTasks: [task('active')] })).toBe(false)
  const lockedUseSelfTestSupported = true as const
  expect(mayHoldLockedSession({ lockedUseSelfTestSupported })).toBe(false)
  expect(
    mayHoldLockedSession({ lockedUseSelfTestSupported, computerUseTasks: [task('revoked')] }),
  ).toBe(false)
  expect(
    mayHoldLockedSession({ lockedUseSelfTestSupported, computerUseTasks: [task('active')] }),
  ).toBe(true)
})

it('shows a session from unlock until the relock ends', () => {
  const base = { grantId: 'g', taskId: 'fix', expiresAt: '2026-01-01' }
  expect(lockedSession(status({ state: 'none' }))).toBeNull()
  expect(lockedSession(status({ state: 'failed', message: 'No' }))).toBeNull()
  expect(lockedSession(status({ state: 'preparing', ...base }))?.state).toBe('preparing')
  const active = lockedSession(status({ state: 'active', deviceId: 'phone', ...base }))!
  expect(active).toEqual({ target: 'locked', state: 'active' })
  expect(lockedSessionLabel(active)).toBe('Locked Cua active on {value0}')
  expect(lockedSession(status({ state: 'relocking', grantId: 'g' }))?.state).toBe('relocking')
})

it('shows a running private desktop on Linux', () => {
  expect(lockedSession(status({ state: 'none' }, true))).toEqual({
    target: 'private',
    state: 'active',
  })
})

it('never reports success when the relock is not confirmed', () => {
  const result = { ok: false, relocked: false, cancelledRuns: 1, revokedAt: '2026-01-01' }
  expect(panicRelockMessage(result)).toContain('Lock that computer by hand now')
  expect(panicRelockMessage({ ...result, ok: true, relocked: true })).toContain('1 run was stopped')
})
