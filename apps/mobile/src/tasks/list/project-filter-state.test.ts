import { expect, it } from 'vite-plus/test'
import {
  decode,
  runtimeProfile,
  runtimeResourceKey,
  snapshotSchema,
  type NestedThread,
  type RuntimeOverview,
} from '@dovo/protocol'
import { projectFilterState, projectHasNestedThread } from './project-filter-state'

function computer(host: string, repositories: readonly object[] | null): RuntimeOverview {
  return {
    profile: runtimeProfile(
      { address: `http://${host}.lan:8787`, token: 'private-device-token-at-least-32-characters' },
      host,
    ),
    connected: true,
    lastSeen: null,
    error: null,
    pulls: null,
    pullError: null,
    snapshot:
      repositories &&
      decode(snapshotSchema, {
        revision: 1,
        owner: false,
        workspace: {
          version: 1,
          runtimeAddress: '',
          repositories,
          agents: [],
          automations: [],
          tasks: [],
        },
        approvals: [],
        questions: [],
        terminals: [],
        runs: [],
        devices: [],
        pendingDevices: [],
      }),
  }
}
const app = (id: string) => ({
  id,
  name: 'App',
  path: `/${id}`,
  branch: 'main',
  gitIdentity: 'github.com/example/app',
})
const local = { id: 'notes', name: 'Notes', path: '/notes', branch: 'main' }
const child = (facts: Partial<NestedThread>) => facts as NestedThread

it('selects every copy of a shared project and no other project', () => {
  const mac = computer('mac', [app('app'), local])
  const linux = computer('linux', [app('checkout')])
  const filter = projectFilterState([mac, linux], 'github.com/example/app')

  expect(filter.exists).toBe(true)
  expect(filter.entries.map(({ runtimeId, repository }) => [runtimeId, repository.id])).toEqual([
    [mac.profile.id, 'app'],
    [linux.profile.id, 'checkout'],
  ])
  expect(filter.members.has(runtimeResourceKey(linux.profile.id, 'checkout'))).toBe(true)
  expect(filter.members.has(runtimeResourceKey(mac.profile.id, 'notes'))).toBe(false)
  // The same repository ID on another computer is a different project copy.
  expect(filter.members.has(runtimeResourceKey(linux.profile.id, 'app'))).toBe(false)
})

it('keeps a local project on its own computer', () => {
  const mac = computer('mac', [local])
  const linux = computer('linux', [local])
  const filter = projectFilterState([mac, linux], JSON.stringify([mac.profile.id, 'notes']))

  expect([...filter.members]).toEqual([runtimeResourceKey(mac.profile.id, 'notes')])
})

it('reports a missing project while no computer lists it', () => {
  const key = 'github.com/example/app'
  for (const overviews of [[], [computer('mac', null)], [computer('mac', [local])]]) {
    const filter = projectFilterState(overviews, key)
    expect(filter.exists).toBe(false)
    expect(filter.members.size).toBe(0)
  }
  expect(projectFilterState([computer('mac', [local])], '').exists).toBe(false)
})

it('matches a nested thread by its copy, its shared identity or No Project', () => {
  const mac = computer('mac', [app('app')])
  const key = 'github.com/example/app'
  const { members } = projectFilterState([mac], key)

  expect(
    projectHasNestedThread(members, key, child({ runtimeId: mac.profile.id, repositoryId: 'app' })),
  ).toBe(true)
  // A computer this device has no project list for reports the shared identity.
  expect(
    projectHasNestedThread(members, key, child({ runtimeId: null, projectIdentity: key })),
  ).toBe(true)
  expect(
    projectHasNestedThread(
      members,
      key,
      child({ runtimeId: mac.profile.id, repositoryId: 'notes', projectKind: 'scratch' }),
    ),
  ).toBe(false)
  expect(projectHasNestedThread(new Set(), 'scratch', child({ projectKind: 'scratch' }))).toBe(true)
  expect(projectHasNestedThread(new Set(), 'scratch', child({ projectKind: 'project' }))).toBe(
    false,
  )
})
