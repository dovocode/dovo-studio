import { expect, it } from 'vite-plus/test'
import { systemNotificationAllowed } from './notification-filter'

const all = {
  notifyInput: true,
  notifyDone: true,
  notifyAutomations: true,
  notifySkipFinishedTurns: false,
}
const kinds = ['input', 'done', 'failed', 'checks-passed', 'checks-failed'] as const
const allowed = (preferences: typeof all, automation = false) =>
  kinds.filter((kind) => systemNotificationAllowed({ kind, automation }, preferences))

it('notifies about every event by default', () => {
  expect(allowed(all)).toEqual([...kinds])
  expect(allowed(all, true)).toEqual([...kinds])
})

it('keeps only questions and failures when finished turns are skipped', () => {
  const skip = { ...all, notifySkipFinishedTurns: true }
  expect(allowed(skip)).toEqual(['input', 'failed', 'checks-failed'])
  expect(allowed(skip, true)).toEqual(['input', 'failed', 'checks-failed'])
})

it('never turns on an alert that its own switch has off', () => {
  const skip = { ...all, notifySkipFinishedTurns: true }
  expect(allowed({ ...skip, notifyInput: false })).toEqual(['failed', 'checks-failed'])
  expect(allowed({ ...skip, notifyDone: false })).toEqual(['input'])
  expect(allowed({ ...skip, notifyAutomations: false }, true)).toEqual([])
})
