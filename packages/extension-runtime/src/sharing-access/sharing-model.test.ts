import { describe, expect, it } from 'vite-plus/test'
import { decode, runtimePreferencesSchema } from '@dovo/protocol'
import {
  accessChanges,
  accessSummary,
  pairedClients,
  revocableAccess,
  sortSharedThreads,
  type SharedThreadRow,
  type SharingComputer,
} from './sharing-model'

const device = (id: string, name: string, revokedAt: string | null = null) => ({
  id,
  name,
  createdAt: '2026-12-01T10:00:00.000Z',
  revokedAt,
})
const computer = (id: string, changes: Partial<SharingComputer> = {}): SharingComputer => ({
  id,
  name: id.toUpperCase(),
  connected: true,
  owner: true,
  devices: [],
  ...changes,
})
const preferences = (changes: object = {}) => decode(runtimePreferencesSchema, changes)

describe('pairedClients', () => {
  const computers = [
    computer('a', { devices: [device('1', 'Phone'), device('2', 'Laptop')] }),
    computer('b', {
      devices: [device('3', 'Phone '), device('4', 'Tablet', '2026-12-02T10:00:00.000Z')],
    }),
  ]

  it('shows a phone once with its access on every computer', () => {
    const clients = pairedClients(computers, { showRevoked: false })
    expect(clients.map(({ name }) => name)).toEqual(['Laptop', 'Phone'])
    expect(clients[1]!.access.map(({ computerId }) => computerId)).toEqual(['a', 'b'])
  })

  it('adds revoked clients on request', () => {
    expect(pairedClients(computers, { showRevoked: true }).map(({ name }) => name)).toEqual([
      'Laptop',
      'Phone',
      'Tablet',
    ])
  })
})

describe('revocableAccess', () => {
  it('skips computers this app does not manage, offline computers and revoked devices', () => {
    const computers = [
      computer('mine', {
        devices: [device('1', 'Phone'), device('5', 'Phone', '2026-12-02T10:00:00.000Z')],
      }),
      computer('paired', { owner: false, devices: [device('2', 'Phone')] }),
      computer('offline', { connected: false, devices: [device('3', 'Phone')] }),
    ]
    const clients = pairedClients(computers, { showRevoked: true })
    expect(revocableAccess(clients, computers).map(({ device: { id } }) => id)).toEqual(['1'])
  })
})

describe('access switches', () => {
  const computers = [
    { id: 'a', name: 'A', preferences: preferences({ enableRemoteDesktop: true }) },
    { id: 'b', name: 'B', preferences: preferences({ enableRemoteDesktop: false }) },
  ]

  it('changes only the computers that differ', () => {
    expect(accessSummary(computers, 'enableRemoteDesktop')).toEqual({
      on: 1,
      total: 2,
      allOn: false,
    })
    expect(accessChanges(computers, 'enableRemoteDesktop', true)).toEqual([
      { id: 'b', name: 'B', current: false, next: true },
    ])
    expect(accessChanges(computers, 'enableRemoteDesktop', false).map(({ id }) => id)).toEqual([
      'a',
    ])
  })

  it('reads a missing shared retrieval preference as On', () => {
    expect(accessSummary(computers, 'enableSharedRetrieval').allOn).toBe(true)
    expect(accessChanges(computers, 'enableSharedRetrieval', false)).toEqual([
      { id: 'a', name: 'A', current: undefined, next: false },
      { id: 'b', name: 'B', current: undefined, next: false },
    ])
  })

  it('reports nothing as fully on when no computer is shown', () => {
    expect(accessSummary([], 'enableRemoteDesktop').allOn).toBe(false)
  })
})

it('lists the share that ends first at the top', () => {
  const row = (id: string, expiresAt: string) => ({ id, expiresAt }) as SharedThreadRow
  expect(
    sortSharedThreads([
      row('late', '2026-12-31T10:00:00.000Z'),
      row('soon', '2026-12-30T10:00:00.000Z'),
    ]).map(({ id }) => id),
  ).toEqual(['soon', 'late'])
})
