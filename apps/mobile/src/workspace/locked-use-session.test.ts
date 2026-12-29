import type { CuaComputerUseStatus } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { lockedUseAuditLabel, lockedUseSession, mayHoldLockedUse } from './locked-use-session'

const status = (grant: CuaComputerUseStatus['lockedUse']['grant'], running = false) => ({
  lockedUse: {
    provider: 'macos' as const,
    authModel: 'device-signed' as const,
    state: 'ready' as const,
    enabled: true,
    pluginInstalled: true,
    brokerRunning: true,
    enrolledDevices: [],
    grant,
  },
  privateDesktop: { supported: true, available: true, enabled: true, running },
})

it('reports a session from the approval until the relock is complete', () => {
  const held = { grantId: 'g', taskId: 'thread', expiresAt: '2026-12-29T12:00:00Z' }
  expect(lockedUseSession(status({ state: 'preparing', ...held }))).toEqual({
    kind: 'locked',
    taskId: 'thread',
  })
  expect(lockedUseSession(status({ state: 'active', deviceId: 'phone', ...held }))).toEqual({
    kind: 'locked',
    taskId: 'thread',
  })
  expect(lockedUseSession(status({ state: 'relocking', grantId: 'g' }))).toEqual({ kind: 'locked' })
  expect(lockedUseSession(status({ state: 'none' }))).toBeUndefined()
  expect(lockedUseSession(status({ state: 'failed', message: 'No broker' }))).toBeUndefined()
})

it('reports a running private Linux desktop', () => {
  expect(lockedUseSession(status({ state: 'none' }, true))).toEqual({ kind: 'private' })
})

it('polls only a computer with a computer-use turn and the relock route', () => {
  const computerUseTasks = [{ taskId: 'thread', state: 'active' as const, updatedAt: 1 }]
  const current = {
    lockedUseSelfTestSupported: true as const,
    cuaLockAwarenessSupported: true as const,
    computerUseTasks,
  }
  expect(mayHoldLockedUse(current)).toBe(true)
  expect(mayHoldLockedUse(current, 'thread')).toBe(true)
  expect(mayHoldLockedUse(current, 'other')).toBe(false)
  expect(mayHoldLockedUse({ ...current, computerUseTasks: undefined })).toBe(false)
  expect(mayHoldLockedUse({ ...current, lockedUseSelfTestSupported: undefined })).toBe(false)
  expect(mayHoldLockedUse(null)).toBe(false)
})

it('keeps an unknown event readable', () => {
  expect(lockedUseAuditLabel('relock-failed')).toBe('Relock failed')
  expect(lockedUseAuditLabel('future-event')).toBe('future-event')
})
