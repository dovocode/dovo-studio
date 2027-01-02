import { expect, it } from 'vite-plus/test'
import type { CaptainCrewRef, DirectorClaim } from '@dovo/protocol'
import { directorThreadLink } from './thread-link'

const at = '2026-12-01T10:00:00.000Z'
const director = (attached: CaptainCrewRef[] = [], id = 'd') => ({
  runtimeId: 'mac',
  task: { id, captain: { enabled: true, revision: 'r', updatedAt: at, attached } },
})
const claim: DirectorClaim = {
  claimId: 'c',
  generation: 1,
  directorRuntimeId: 'mac',
  directorTaskId: 'd',
  claimedAt: at,
}
const ref = { runtimeId: 'linux', threadId: 'a', addedAt: at }
const thread = (directorClaim?: DirectorClaim) => ({
  runtimeId: 'linux',
  task: { id: 'a', directorClaim },
})

it('tells a managed thread from a watched one', () => {
  expect(directorThreadLink(director([{ ...ref, mode: 'managed' }]), thread())).toBe('managed')
  expect(directorThreadLink(director([{ ...ref, mode: 'watch' }]), thread())).toBe('watch')
  // Links saved before Directors v2 have no mode.
  expect(directorThreadLink(director([ref]), thread())).toBe('watch')
  expect(directorThreadLink(director([{ ...ref, runtimeId: 'mac' }]), thread())).toBeUndefined()
})

it('trusts the claim of the thread before the links of the Director arrive', () => {
  expect(directorThreadLink(director(), thread(claim))).toBe('managed')
  expect(directorThreadLink(director([ref]), thread(claim))).toBe('managed')
  // Another Director can watch the same thread.
  expect(directorThreadLink(director([ref], 'other'), thread(claim))).toBe('watch')
})
