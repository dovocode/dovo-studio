import AsyncStorage from '@react-native-async-storage/async-storage'
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { useMemo, useEffect, useRef, useSyncExternalStore } from 'react'
import {
  hasAcpLaunch,
  modelCatalogSchema,
  modelDiscoveryInput,
  modelDisplayName,
  type AgentDiscovery,
  type RuntimeProfile,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { useAppActive } from '../runtime/state/app-active'
import { useApplicationState } from '../runtime/state/application-state'
import * as runtimeProvider from '../runtime/connection/provider'
import { useRuntimeSelector } from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import type { Runtime } from '../runtime/connection/context'
import {
  MobileModelCatalogCache,
  mobileModelCatalogScope,
  mobileModelCatalogScopeReader,
} from './model-catalog-cache'

const cachedSchema = Schema.NullOr(modelCatalogSchema)
const cache = new MobileModelCatalogCache(AsyncStorage, (key) =>
  digestStringAsync(CryptoDigestAlgorithm.SHA256, key),
)
type CatalogScope = ReturnType<typeof mobileModelCatalogScope>
const sameScope = (left: CatalogScope | null, right: CatalogScope | null) =>
  left?.key === right?.key && left?.presentationKey === right?.presentationKey
export function loadMobileModelCatalog(
  profile: RuntimeProfile,
  agent: AgentDiscovery,
  request: (
    input: AgentDiscovery & { refresh: boolean },
  ) => Promise<import('@dovo/protocol').ModelCatalog>,
  refresh = false,
  snapshot?: RuntimeSnapshot | null,
  cachedRequest?: () => Promise<import('@dovo/protocol').ModelCatalog | null>,
) {
  const scope = mobileModelCatalogScope(profile, agent, snapshot)
  return cache.load(
    scope,
    () => request({ ...modelDiscoveryInput(agent), refresh: refresh || !!scope.accountScoped }),
    refresh,
    scope.accountScoped ? undefined : cachedRequest,
  )
}
/** Rows only read cached metadata. Discovery is shared by composer and model settings. */
export function useCachedModelCatalog(
  agent: AgentDiscovery | undefined,
  profile: RuntimeProfile | undefined,
) {
  const scope = useRuntimeSelector(
    useMemo(() => mobileModelCatalogScopeReader(profile, agent), [agent, profile]),
    sameScope,
  )
  const key = scope?.key ?? ''
  const catalog = useSyncExternalStore(
    cache.subscribe,
    () => (scope ? cache.peek(scope) : null),
    () => null,
  )
  useEffect(() => {
    if (scope)
      void cache
        .ensure(scope)
        .catch((error: unknown) => console.warn('Could not restore model metadata', error))
  }, [key])
  return {
    catalog,
    modelName: agent
      ? modelDisplayName(
          agent.model,
          catalog?.models.find((model) => model.id === agent.model)?.name,
        )
      : '',
  }
}
const selectCatalogConnection = (runtime: Runtime) => ({
  profile: runtime.profile,
  connected: runtime.connected,
  readRuntime: runtime.readRuntime,
})

export function useModelCatalog(agent: AgentDiscovery | undefined, active = true) {
  const { profile, connected, readRuntime } = useSelectedRuntime(
    runtimeProvider,
    selectCatalogConnection,
  )
  const scope = useRuntimeSelector(
    useMemo(() => mobileModelCatalogScopeReader(profile ?? undefined, agent), [agent, profile]),
    sameScope,
  )
  const foreground = useAppActive()
  const key = scope?.key ?? ''
  const catalog = useSyncExternalStore(
    cache.subscribe,
    () => (scope ? cache.peek(scope) : null),
    () => null,
  )
  useEffect(() => {
    if (scope)
      void cache
        .ensure(scope)
        .catch((error: unknown) => console.warn('Could not restore model metadata', error))
  }, [key])
  const modelName = agent
    ? modelDisplayName(agent.model, catalog?.models.find((model) => model.id === agent.model)?.name)
    : ''
  const [state, setState] = useApplicationState({ key: '', loading: false, error: '' })
  const [refresh, setRefresh] = useApplicationState({ key: '', sequence: 0 })
  const lastRefresh = useRef(0)
  const requestedRefresh = refresh.key === key ? refresh.sequence : 0
  const canDiscover =
    !!agent &&
    !!profile &&
    connected &&
    active &&
    foreground &&
    (agent.provider !== 'acp' || hasAcpLaunch(agent) || requestedRefresh > 0)
  useEffect(() => {
    if (!canDiscover || !agent || !profile || !scope) return
    let stopped = false
    const force = requestedRefresh > lastRefresh.current
    if (!force && !cache.isStale(scope)) {
      setState({ key, loading: false, error: '' })
      return
    }
    const backgroundRevalidate = !force && cache.isFresh(scope)
    setState({ key, loading: !backgroundRevalidate, error: '' })
    const timer = setTimeout(() => {
      if (force) lastRefresh.current = requestedRefresh
      void cache
        .load(
          scope,
          () =>
            readRuntime(
              profile,
              '/api/agents/models',
              { ...modelDiscoveryInput(agent), refresh: force || !!scope.accountScoped },
              modelCatalogSchema,
            ),
          force,
          scope.accountScoped
            ? undefined
            : () =>
                readRuntime(
                  profile,
                  '/api/agents/models/cached',
                  modelDiscoveryInput(agent),
                  cachedSchema,
                ),
        )
        .then(() => {
          if (!stopped) setState({ key, loading: false, error: '' })
        })
        .catch((error: unknown) => {
          if (!stopped) setState({ key, loading: false, error: String(error) })
        })
    }, 200)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [key, canDiscover, profile, readRuntime, requestedRefresh])
  return {
    catalog,
    modelName,
    canDiscover,
    // Until the effect records this key, an unread list counts as loading, not as empty.
    loading: canDiscover && (state.key === key ? state.loading : !!scope && !cache.isFresh(scope)),
    error: state.key === key ? state.error : '',
    refresh: () => setRefresh(({ sequence }) => ({ key, sequence: sequence + 1 })),
  }
}
