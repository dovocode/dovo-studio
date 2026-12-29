import { expect, it } from 'vite-plus/test'
import { describeLockedUseEvent, firstFailedCheck } from './model'

const names = {
  devices: [{ deviceId: 'phone', deviceName: 'Pixel' }],
  tasks: [{ id: 'fix', title: 'Fix login' }],
}
const event = (action: string, actor: string | null, detail: string | null) =>
  describeLockedUseEvent({ id: '1', action, actor, detail, timestamp: '2026-01-01' }, names)

it('names the device and thread of an unlock', () => {
  expect(event('unlock', 'phone', 'fix')).toEqual({
    label: 'Unlocked for an agent',
    tone: 'normal',
    actor: 'Pixel',
    subject: 'Fix login',
  })
})

it('keeps the ids of a deleted thread and a removed device readable', () => {
  expect(event('relock', 'old-phone', 'gone')).toMatchObject({
    actor: 'old-phone',
    subject: 'gone',
  })
})

it('marks a relock that did not take effect as danger', () => {
  expect(event('relock-failed', 'phone', 'fix').tone).toBe('danger')
  expect(event('panic-relock', 'phone', 'Relock unconfirmed')).toMatchObject({
    label: 'Emergency relock not confirmed',
    tone: 'danger',
  })
  expect(event('panic-relock', 'phone', 'Revoked')).toMatchObject({
    label: 'Emergency relock',
    tone: 'success',
    subject: '',
  })
})

it('shows events from a newer runtime as they are', () => {
  expect(event('key-rotated', null, null)).toEqual({
    label: 'key-rotated',
    tone: 'normal',
    actor: '',
    subject: '',
  })
})

it('points to the first stage that needs repair', () => {
  const check = (id: string, status: 'pass' | 'fail') => ({ id, label: id, status, detail: '' })
  const test = (...checks: ReturnType<typeof check>[]) => ({ ok: false, checks, testedAt: '' })
  expect(
    firstFailedCheck(
      test(check('plugin', 'pass'), check('broker', 'fail'), check('relock', 'fail')),
    )?.id,
  ).toBe('broker')
  expect(firstFailedCheck(test(check('plugin', 'pass')))).toBeUndefined()
})
