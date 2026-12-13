import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  clearRuntimeRequestCache,
  seedRuntimeSnapshotCache,
  snapshotResponseCache,
} from './snapshot-memory-cache'

afterEach(() => {
  clearRuntimeRequestCache()
  vi.unstubAllGlobals()
})

it('does not retain a snapshot larger than its total memory budget', () => {
  snapshotResponseCache('http://host', 'credential').save(
    'W/"large"',
    'x'.repeat(16 * 1024 * 1024 + 1),
  )
  expect(snapshotResponseCache('http://host', 'credential').tag).toBeUndefined()
})

it('falls back safely when a mobile JavaScript engine has no WeakRef', () => {
  vi.stubGlobal('WeakRef', undefined)
  snapshotResponseCache('http://host', 'credential').save(
    'W/"large"',
    'x'.repeat(16 * 1024 * 1024 + 1),
    { revision: 1 },
  )
  expect(snapshotResponseCache('http://host', 'credential').tag).toBeUndefined()
})
it('does not let an older response replace or evict a newer successful cache entry', () => {
  const first = snapshotResponseCache('http://host', 'credential')
  const second = snapshotResponseCache('http://host', 'credential')
  second.save('W/"new"', 'new body', { revision: 2 })
  first.save('W/"old"', 'old body', { revision: 1 })
  first.remove()
  const cached = snapshotResponseCache('http://host', 'credential')
  expect(cached.tag).toBe('W/"new"')
  expect(cached.body()).toBe('new body')
})
it('allows a newer response to replace an earlier result without suppressing completed reads', () => {
  const first = snapshotResponseCache('http://host', 'credential')
  const second = snapshotResponseCache('http://host', 'credential')
  first.save('W/"old"', 'old body')
  expect(snapshotResponseCache('http://host', 'credential').body()).toBe('old body')
  second.save('W/"new"', 'new body')
  expect(snapshotResponseCache('http://host', 'credential').body()).toBe('new body')
})
it('protects a freshly validated 304 baseline even without WeakRef support', () => {
  vi.stubGlobal('WeakRef', undefined)
  snapshotResponseCache('http://host', 'credential').save('W/"current"', 'current body')
  const old = snapshotResponseCache('http://host', 'credential')
  const validated = snapshotResponseCache('http://host', 'credential')
  validated.refresh({ revision: 2 })
  old.save('W/"old"', 'old body')
  expect(snapshotResponseCache('http://host', 'credential').tag).toBe('W/"current"')
})

it('evicts older bodies when their combined size exceeds the memory budget', () => {
  snapshotResponseCache('http://first', 'credential').save(
    'W/"first"',
    'x'.repeat(10 * 1024 * 1024),
  )
  snapshotResponseCache('http://second', 'credential').save(
    'W/"second"',
    'x'.repeat(10 * 1024 * 1024),
  )
  expect(snapshotResponseCache('http://first', 'credential').tag).toBeUndefined()
  expect(snapshotResponseCache('http://second', 'credential').tag).toBe('W/"second"')
})

it('seeds HTTP ETag cache entries from live WebSocket snapshots without regressing newer revisions', () => {
  const newer = { revision: 5 }
  const older = { revision: 4 }
  seedRuntimeSnapshotCache(
    'http://live-seed',
    'credential',
    '/api/snapshot?scope=threads',
    'W/"r5"',
    newer,
  )
  const cached = snapshotResponseCache(
    'http://live-seed',
    'credential',
    '/api/snapshot?scope=threads',
  )
  expect(cached.tag).toBe('W/"r5"')
  expect(cached.value()).toBe(newer)
  // Older revision must not overwrite a newer seeded tag.
  seedRuntimeSnapshotCache(
    'http://live-seed',
    'credential',
    '/api/snapshot?scope=threads',
    'W/"r4"',
    older,
  )
  expect(
    snapshotResponseCache('http://live-seed', 'credential', '/api/snapshot?scope=threads').tag,
  ).toBe('W/"r5"')

  // A restarted runtime resets revisions with a new runtimeInstanceId and must replace the old ETag.
  const preRestart = { runtimeInstanceId: 'runtime-a', revision: 50 }
  const postRestart = { runtimeInstanceId: 'runtime-b', revision: 1 }
  seedRuntimeSnapshotCache(
    'http://restart-seed',
    'credential',
    '/api/snapshot?scope=threads',
    'W/"a-50"',
    preRestart,
  )
  seedRuntimeSnapshotCache(
    'http://restart-seed',
    'credential',
    '/api/snapshot?scope=threads',
    'W/"a-49"',
    { runtimeInstanceId: 'runtime-a', revision: 49 },
  )
  expect(
    snapshotResponseCache('http://restart-seed', 'credential', '/api/snapshot?scope=threads').tag,
  ).toBe('W/"a-50"')
  seedRuntimeSnapshotCache(
    'http://restart-seed',
    'credential',
    '/api/snapshot?scope=threads',
    'W/"b-1"',
    postRestart,
  )
  const restarted = snapshotResponseCache(
    'http://restart-seed',
    'credential',
    '/api/snapshot?scope=threads',
  )
  expect(restarted.tag).toBe('W/"b-1"')
  expect(restarted.value()).toBe(postRestart)
})
