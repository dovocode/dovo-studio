import { expect, it } from 'vite-plus/test'
import type { CaptainPeerInfo } from '../captains/captain-actions'
import { mergePeerGrants } from './peer-grants'

const peer = (runtimeId: string, durable: boolean): CaptainPeerInfo => ({
  runtimeId,
  name: runtimeId,
  address: `http://${runtimeId}:4100`,
  durable,
  updatedAt: '2026-12-01T10:00:00.000Z',
})

it('keeps a revoked computer and computers without a grant in the list', () => {
  const known = [peer('linux', true), peer('mac', true), peer('nas', false)]
  expect(mergePeerGrants(known, [peer('mac', true)])).toEqual([
    peer('linux', false),
    peer('mac', true),
    peer('nas', false),
  ])
})

it('accepts a reply that lists every computer', () => {
  const known = [peer('linux', true)]
  expect(mergePeerGrants(known, [peer('new', true), peer('linux', false)])).toEqual([
    peer('linux', false),
    peer('new', true),
  ])
})
