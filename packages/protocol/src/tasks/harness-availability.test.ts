import { describe, expect, it } from 'vite-plus/test'
import {
  isHarnessAvailabilityCacheable,
  resolveHarnessAvailability,
  type HarnessAvailability,
} from './harness-availability.js'

const noneAvailable: HarnessAvailability = [
  { id: 'harness:codex', available: false },
  { id: 'harness:claude', available: false },
]

const someAvailable: HarnessAvailability = [
  { id: 'harness:codex', available: true },
  {
    id: 'harness:claude',
    available: true,
    claudeAutoDisabledBy: 'user',
    sandbox: { supported: false, note: 'Needs container login' },
  },
  { id: 'harness:opencode', available: false },
]

describe('resolveHarnessAvailability', () => {
  it('stays loading instead of reporting empty availability when re-probing an expired all-unavailable cache entry', () => {
    const probing = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-b:repo-1',
      fallbackKey: 'runtime-b:repo-1',
      exactChoices: noneAvailable,
      fallbackChoices: null,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-b:repo-1', loading: true, error: '' },
    })

    expect(probing.loaded).toBe(false)
    expect(probing.loading).toBe(true)
    expect(probing.available.size).toBe(0)
    expect(probing.error).toBe('')

    const switchedBackBeforeEffect = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-b:repo-1',
      fallbackKey: 'runtime-b:repo-1',
      exactChoices: noneAvailable,
      fallbackChoices: null,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-a:repo-1', loading: false, error: '' },
    })

    expect(switchedBackBeforeEffect.loaded).toBe(false)
    expect(switchedBackBeforeEffect.loading).toBe(true)
    expect(switchedBackBeforeEffect.available.size).toBe(0)
  })

  it('reports loaded empty availability only after the current probe settles without error', () => {
    const settledEmpty = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-b:repo-1',
      fallbackKey: 'runtime-b:repo-1',
      exactChoices: noneAvailable,
      fallbackChoices: null,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-b:repo-1', loading: false, error: '' },
    })

    expect(settledEmpty.loaded).toBe(true)
    expect(settledEmpty.loading).toBe(false)
    expect(settledEmpty.available.size).toBe(0)
    expect(settledEmpty.error).toBe('')
  })

  it('never reports loaded availability while disconnected', () => {
    const disconnected = resolveHarnessAvailability({
      connected: false,
      active: true,
      key: 'runtime-b:repo-1',
      fallbackKey: 'runtime-b:repo-1',
      exactChoices: noneAvailable,
      fallbackChoices: null,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-b:repo-1', loading: false, error: '' },
    })

    expect(disconnected.loaded).toBe(false)
    expect(disconnected.loading).toBe(false)
    expect(disconnected.available.size).toBe(0)
  })

  it('keeps stale available providers visible while refreshing and handles fresh fallback caches', () => {
    expect(isHarnessAvailabilityCacheable(someAvailable)).toBe(true)
    expect(isHarnessAvailabilityCacheable(noneAvailable)).toBe(false)

    const staleUsable = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-a:repo-1',
      fallbackKey: 'runtime-a:repo-1',
      exactChoices: someAvailable,
      fallbackChoices: null,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-a:repo-1', loading: true, error: '' },
    })

    expect(staleUsable.loaded).toBe(true)
    expect(staleUsable.loading).toBe(false)
    expect([...staleUsable.available]).toEqual(['harness:codex', 'harness:claude'])
    expect(staleUsable.claudeAutoLimits.get('harness:claude')).toBe('user')

    const freshFallback = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-a:repo-1:task-1',
      fallbackKey: 'runtime-a:repo-1',
      exactChoices: null,
      fallbackChoices: someAvailable,
      exactFresh: false,
      fallbackFresh: true,
      state: { key: 'runtime-a:repo-1:task-1', loading: true, error: '' },
    })

    expect(freshFallback.loaded).toBe(true)
    expect(freshFallback.loading).toBe(false)
    expect([...freshFallback.available]).toEqual(['harness:codex', 'harness:claude'])

    const expiredEmptyFallback = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-a:repo-1:task-1',
      fallbackKey: 'runtime-a:repo-1',
      exactChoices: null,
      fallbackChoices: noneAvailable,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-a:repo-1:task-1', loading: true, error: '' },
    })

    expect(expiredEmptyFallback.loaded).toBe(false)
    expect(expiredEmptyFallback.loading).toBe(true)
  })

  it('surfaces errors cleanly and filters sandbox-unsupported harnesses', () => {
    const failed = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-a:repo-1',
      fallbackKey: 'runtime-a:repo-1',
      exactChoices: null,
      fallbackChoices: null,
      exactFresh: false,
      fallbackFresh: false,
      state: { key: 'runtime-a:repo-1', loading: false, error: 'Runtime unreachable' },
    })

    expect(failed.loaded).toBe(false)
    expect(failed.loading).toBe(false)
    expect(failed.error).toBe('Runtime unreachable')

    const sandboxed = resolveHarnessAvailability({
      connected: true,
      active: true,
      key: 'runtime-a:repo-1',
      fallbackKey: 'runtime-a:repo-1',
      exactChoices: someAvailable,
      fallbackChoices: null,
      exactFresh: true,
      fallbackFresh: false,
      state: { key: 'runtime-a:repo-1', loading: false, error: '' },
      sandboxed: true,
    })

    expect(sandboxed.loaded).toBe(true)
    expect([...sandboxed.available]).toEqual(['harness:codex'])
    expect(sandboxed.claudeAutoLimits.size).toBe(0)
    expect(sandboxed.sandboxNotes).toEqual([
      { id: 'harness:claude', supported: false, note: 'Needs container login' },
    ])
  })
})
