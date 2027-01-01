import { DiscoveryCache } from '@dovo/client-runtime'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import {
  harnessAvailabilitySchema,
  harnessAvailabilityCandidates,
  isHarnessAvailabilityCacheable,
  modelCatalogCacheScope,
  resolveHarnessAvailability,
  type Agent,
  type HarnessAvailability,
} from '@dovo/protocol'
import { useApplicationState } from '../runtime/state/application-state'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useAppActive } from '../runtime/state/app-active'

const cache = new DiscoveryCache<HarnessAvailability>(120_000, {
  cacheable: isHarnessAvailabilityCacheable,
  retainOnError: false,
  maxPending: 64,
})

export function useHarnessAvailability(
  repositoryId: string | undefined,
  agents: readonly Agent[],
  /** The thread runs in a container sandbox: only harnesses that can run there are available. */
  sandboxed = false,
  access?: { taskId?: string },
  active = true,
) {
  const keyCache = useRef<{
    inputs: readonly unknown[]
    key: string
    fallbackKey: string
  } | null>(null)
  const { profile, connected, readRuntime, key, fallbackKey } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => {
      const snap = runtime.snapshot
      const inputs = [
        repositoryId,
        !!access,
        access?.taskId,
        agents,
        runtime.profile?.id,
        runtime.profile?.connection?.runtimeId,
        runtime.profile?.connection?.address,
        runtime.profile?.connection?.token,
        snap?.runtimeId,
        snap?.runtimeInstanceId,
        snap?.acpInstallations,
        snap?.catalogGenerations,
        snap?.workspace?.planLimits,
      ]
      const cached = keyCache.current
      let nextKey = cached?.key
      let nextFallbackKey = cached?.fallbackKey
      if (!cached || inputs.some((value, index) => value !== cached.inputs[index])) {
        const candidates = harnessAvailabilityCandidates(agents, snap?.acpInstallations ?? [])
          .map(({ id, agent }) => [
            id,
            modelCatalogCacheScope(runtime.profile?.id, runtime.profile?.connection, snap, agent)
              .key,
          ])
          .sort(([left], [right]) => left.localeCompare(right))
        nextKey = JSON.stringify([repositoryId, !!access, access?.taskId, candidates])
        nextFallbackKey = JSON.stringify([repositoryId, false, undefined, candidates])
        keyCache.current = { inputs, key: nextKey, fallbackKey: nextFallbackKey }
      }
      return {
        profile: runtime.profile,
        connected: runtime.connected,
        readRuntime: runtime.readRuntime,
        key: nextKey!,
        fallbackKey: nextFallbackKey!,
      }
    },
    sameRuntimeSlice,
  )
  const foreground = useAppActive()
  const exactChoices = useSyncExternalStore(
    cache.subscribe,
    () => cache.peek(key),
    () => null,
  )
  const fallbackChoices = useSyncExternalStore(
    cache.subscribe,
    () => (fallbackKey !== key ? cache.peek(fallbackKey) : null),
    () => null,
  )
  const [state, setState] = useApplicationState<{
    key: string
    loading: boolean
    error: string
  }>({ key: '', loading: false, error: '' })
  useEffect(() => {
    if (!active || !profile || !connected || !foreground || !readRuntime) return
    let stopped = false
    setState({ key, loading: !cache.isFresh(key), error: '' })
    void cache
      .load(key, () =>
        readRuntime(
          profile,
          '/api/agents/availability',
          { repositoryId, taskId: access?.taskId, checkAccess: !!access },
          harnessAvailabilitySchema,
        ),
      )
      .then((loaded) => {
        if (!stopped) setState({ key, loading: false, error: '' })
        // Populate the repo-level fallback cache when a task-scoped probe succeeds so
        // opening the picker on another thread in the same repo renders immediately.
        if (fallbackKey !== key && isHarnessAvailabilityCacheable(loaded)) {
          void cache.load(fallbackKey, () => Promise.resolve(loaded)).catch(() => undefined)
        }
      })
      .catch((error: unknown) => {
        if (!stopped) setState({ key, loading: false, error: String(error) })
      })
    return () => {
      stopped = true
    }
  }, [active, profile, key, fallbackKey, connected, foreground, readRuntime])
  return resolveHarnessAvailability({
    connected,
    active: active && foreground,
    key,
    fallbackKey,
    exactChoices,
    fallbackChoices,
    exactFresh: cache.isFresh(key),
    fallbackFresh: fallbackKey !== key && cache.isFresh(fallbackKey),
    state,
    sandboxed,
  })
}
