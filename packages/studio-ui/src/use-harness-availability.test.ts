import { expect, test } from 'vite-plus/test'
import { DiscoveryCache } from '@dovo/studio-core'
import type { HarnessAvailability } from '@dovo/protocol'
import { isHarnessAvailabilityCacheable } from './use-harness-availability'

test('caches partial harness availability so missing CLIs do not bypass the client cache', async () => {
  const partial: HarnessAvailability = [
    { id: 'codex', available: true },
    { id: 'claude', available: true },
    { id: 'opencode', available: false },
    { id: 'hermes', available: false },
  ]
  const noneAvailable: HarnessAvailability = [
    { id: 'codex', available: false },
    { id: 'claude', available: false },
  ]

  expect(isHarnessAvailabilityCacheable(partial)).toBe(true)
  expect(isHarnessAvailabilityCacheable(noneAvailable)).toBe(false)
  expect(isHarnessAvailabilityCacheable([])).toBe(false)

  const cache = new DiscoveryCache<HarnessAvailability>(120_000, {
    cacheable: isHarnessAvailabilityCacheable,
    retainOnError: false,
  })
  let calls = 0
  const load = () =>
    cache.load('repo-1', async () => {
      calls += 1
      return partial
    })

  await load()
  expect(cache.isFresh('repo-1')).toBe(true)
  await load()
  expect(calls).toBe(1)

  let unavailableCalls = 0
  await cache.load('repo-empty', async () => {
    unavailableCalls += 1
    return noneAvailable
  })
  expect(cache.isFresh('repo-empty')).toBe(false)
  await cache.load('repo-empty', async () => {
    unavailableCalls += 1
    return noneAvailable
  })
  expect(unavailableCalls).toBe(2)
})
