import { DiscoveryCache } from '@dovo/studio-core'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import { useSelectedWorkspace } from './workspace-selector'
import { useCatalogVisible } from './catalog-demand'
import {
  harnessAvailabilitySchema,
  harnessAvailabilityCandidates,
  modelCatalogCacheScope,
  type Agent,
  type HarnessAvailability,
} from '@dovo/protocol'

export function isHarnessAvailabilityCacheable(choices: readonly HarnessAvailability[number][]) {
  return choices.length > 0 && choices.some((item) => item.available)
}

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
  const choices = exactChoices ?? fallbackChoices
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
        if (fallbackKey !== key && loaded.length > 0 && loaded.some((item) => item.available)) {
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
  const usable =
    connected &&
    choices !== null &&
    (cache.isFresh(key) ||
      (fallbackKey !== key && exactChoices === null && cache.isFresh(fallbackKey)) ||
      (state.key === key && !state.error) ||
      choices.length > 0)
  const ready = (usable ? choices : []).filter((item) => item.available)
  return {
    claudeAutoLimits: new Map(
      ready.flatMap(({ id, claudeAutoDisabledBy }) =>
        claudeAutoDisabledBy && !sandboxed ? [[id, claudeAutoDisabledBy] as const] : [],
      ),
    ),
    available: new Set(
      ready
        .filter((item) => !sandboxed || item.sandbox?.supported !== false)
        .map((item) => item.id),
    ),
    /** Why a harness cannot run in the sandbox, or what it needs there. */
    sandboxNotes: sandboxed
      ? ready.flatMap((item) => (item.sandbox?.note ? [{ id: item.id, ...item.sandbox }] : []))
      : [],
    loading: active && visible && connected && !usable && (state.key !== key || state.loading),
    loaded: usable,
    error: state.key === key ? state.error : '',
    refresh: () => setRefreshVersion((version) => version + 1),
  }
}
