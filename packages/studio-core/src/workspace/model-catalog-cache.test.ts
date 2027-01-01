/// <reference types="node" />
/// <reference lib="es2024" />
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vite-plus/test'
import {
  createRuntimeReadCache,
  defaultTaskHarness,
  modelCatalogCacheScope,
  type CacheStorage,
} from '@dovo/protocol'
import { browserModelCatalogCache } from './model-catalog-cache'

it('isolates same-address legacy pairings and fences late catalog writes after forgetting', async () => {
  const values = new Map<string, string>()
  const storage: CacheStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value)
    },
    removeItem: async (key) => {
      values.delete(key)
    },
    removePrefix: async (prefix) => {
      for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
    },
  }
  const connection = { address: 'http://host:8787', token: 'first-token' }
  const replacement = { ...connection, token: 'second-token' }
  const cacheFor = (target: typeof connection) =>
    createRuntimeReadCache(target, storage, async (text) =>
      createHash('sha256').update(text).digest('hex'),
    )
  const scopeFor = (target: typeof connection) =>
    modelCatalogCacheScope(target.address, target, null, defaultTaskHarness('codex'))
  const owner = cacheFor(connection)
  const cache = browserModelCatalogCache(owner)
  expect(browserModelCatalogCache(owner)).toBe(cache)
  const scope = scopeFor(connection)
  expect(scopeFor(replacement)).not.toEqual(scope)
  const first = { models: [{ id: 'a', name: 'Private model' }], reasoning: [] }
  await cache.load(scope, async () => first)
  await vi.waitFor(() => expect(values.size).toBeGreaterThan(0))
  const restored = browserModelCatalogCache(cacheFor(connection))
  await restored.ensure(scope)
  expect(restored.peek(scope)).toMatchObject(first)
  expect(restored.peekLive(scope)).toBeNull()
  const other = browserModelCatalogCache(cacheFor(replacement))
  await other.ensure(scope)
  expect(other.peek(scope)).toBeNull()

  const delayed = Promise.withResolvers<typeof first>()
  const request = vi.fn<() => Promise<typeof first>>(() => delayed.promise)
  const pending = cache.load(scope, request, true)
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  await owner.clear()
  delayed.resolve(first)
  await pending
  const reopened = browserModelCatalogCache(cacheFor(connection))
  await reopened.ensure(scope)
  expect(reopened.peek(scope)).toBeNull()
})
