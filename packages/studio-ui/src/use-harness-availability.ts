import { DiscoveryCache } from '@dovo/studio-core'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import { useSelectedWorkspace } from './workspace-selector'
import { useCatalogVisible } from './catalog-demand'
import {
  harnessAvailabilitySchema,
  harnessAvailabilityCandidates,
  isHarnessAvailabilityCacheable,
  modelCatalogCacheScope,
  resolveHarnessAvailability,
  type Agent,
  type HarnessAvailability,
} from '@dovo/protocol'

export { isHarnessAvailabilityCacheable } from '@dovo/protocol'

const cache = new DiscoveryCache<HarnessAvailability>(120_000, {
  cacheable: isHarnessAvailabilityCacheable,
  retainOnError: false,
  maxPending: 64,
})

export function useHarnessAvailability(
  repositoryId: string | undefined,
  active: boolean,
  agents: readonly Agent[],
  prefetch = false,
  /** The thread runs in a container sandbox: only harnesses that can run there are available. */
  sandboxed = false,
  access?: { taskId?: string },
) {
  const keyCache = useRef<{
    inputs: readonly unknown[]
    key: string
    fallbackKey: string
  } | null>(null)
  const { connected, request, key, fallbackKey } = useSelectedWorkspace((store) => {
    const snap = store.snapshot
    const inputs = [
      repositoryId,
      !!access,
      access?.taskId,
      agents,
      store.activeRuntimeId,
      store.connection?.runtimeId,
      store.connection?.address,
      store.connection?.token,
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
          modelCatalogCacheScope(store.activeRuntimeId, store.connection, snap, agent).key,
        ])
        .sort(([left], [right]) => left.localeCompare(right))
      nextKey = JSON.stringify([repositoryId, !!access, access?.taskId, candidates])
      nextFallbackKey = JSON.stringify([repositoryId, false, undefined, candidates])
      keyCache.current = { inputs, key: nextKey, fallbackKey: nextFallbackKey }
    }
    return {
      connected: store.connected,
      request: store.request,
      key: nextKey!,
      fallbackKey: nextFallbackKey!,
    }
  })
  const visible = useCatalogVisible()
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
  const [refreshVersion, setRefreshVersion] = useApplicationState(0)
  const requestedRefresh = useRef(0)
  useEffect(() => {
    if ((!active && !prefetch) || !visible || !connected) return
    let stopped = false
    const refresh = refreshVersion !== requestedRefresh.current
    requestedRefresh.current = refreshVersion
    setState(() => ({
      key,
      loading: refresh || !cache.isFresh(key),
      error: '',
    }))
    void cache
      .load(
        key,
        () =>
          request(
            '/api/agents/availability',
            { repositoryId, taskId: access?.taskId, checkAccess: !!access, refresh },
            harnessAvailabilitySchema,
          ),
        refresh,
      )
      .then((loaded) => {
        if (!stopped) setState({ key, loading: false, error: '' })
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
  }, [key, fallbackKey, active, prefetch, visible, connected, request, refreshVersion])
  return {
    ...resolveHarnessAvailability({
      connected,
      active: active && visible,
      key,
      fallbackKey,
      exactChoices,
      fallbackChoices,
      exactFresh: cache.isFresh(key),
      fallbackFresh: fallbackKey !== key && cache.isFresh(fallbackKey),
      state,
      sandboxed,
    }),
    refresh: () => setRefreshVersion((version) => version + 1),
  }
}
