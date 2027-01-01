import { browserModelCatalogCache } from '@dovo/studio-core'
import { modelDisplayName, modelCatalogCacheScope, modelCatalogAccountScope } from '@dovo/protocol'
import { Schema } from 'effect'
import { useCatalogVisible } from './catalog-demand'
import { createModelLabels, modelLabelScope, type ModelLabelHarness } from './model-labels'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import {
  modelCatalogSchema,
  modelDiscoveryInput,
  type TaskHarness,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useSelectedWorkspaceExact } from './workspace-selector'
const modelLabels = (() => {
  try {
    return createModelLabels(localStorage)
  } catch {
    return createModelLabels()
  }
})()
function useSavedLabel(scope: string | undefined, harness: ModelLabelHarness | undefined) {
  return useSyncExternalStore(
    modelLabels.subscribe,
    () => (scope && harness ? modelLabels.get(scope, harness) : undefined),
    () => undefined,
  )
}

/** List rows only need the matching pairing and saved label, never live discovery. */
export function useModelLabel(address: string | undefined, harness: ModelLabelHarness | undefined) {
  const connection = useSelectedWorkspaceExact((store) =>
    store.connection?.address === address
      ? store.connection
      : store.runtimeRegistry?.profiles.find((item) => item.connection.address === address)
          ?.connection,
  )
  const scope = useMemo(() => (connection ? modelLabelScope(connection) : undefined), [connection])
  return useSavedLabel(scope, harness)
}
const standaloneCatalogs = browserModelCatalogCache()
const cachedSchema = Schema.NullOr(modelCatalogSchema)
export function useHarnessCatalog(harness: TaskHarness, active: boolean) {
  const input = modelDiscoveryInput(harness)
  const discoveryKey = JSON.stringify(input)
  const generationId =
    harness.provider === 'acp' && harness.acpInstallationId
      ? `acp:${harness.acpInstallationId}`
      : harness.provider
  const scopeCache = useRef<{
    inputs: readonly (string | boolean | undefined)[]
    scope: ReturnType<typeof modelCatalogCacheScope>
  } | null>(null)
  const { request, connected, connection, scope, readCache } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => {
      const snap = store.snapshot
      const installation =
        harness.provider === 'acp'
          ? snap?.acpInstallations.find((item) => item.id === harness.acpInstallationId)
          : undefined
      const inputs = [
        store.activeRuntimeId ?? undefined,
        store.connection?.runtimeId,
        store.connection?.address,
        store.connection?.token,
        snap?.runtimeId,
        snap?.runtimeInstanceId,
        snap?.catalogGenerations?.[generationId],
        modelCatalogAccountScope(snap, harness.provider),
        installation?.version,
        installation?.installedAt,
        installation ? !!installation.needsRepair : undefined,
        discoveryKey,
      ]
      const cached = scopeCache.current
      let nextScope = cached?.scope
      if (!cached || inputs.some((value, index) => value !== cached.inputs[index])) {
        nextScope = modelCatalogCacheScope(store.activeRuntimeId, store.connection, snap, harness)
        scopeCache.current = { inputs, scope: nextScope }
      }
      return {
        request: store.request,
        readCache: store.readCache,
        connected: store.connected,
        connection: store.connection,
        scope: nextScope!,
      }
    },
  )
  const cachedCatalogs = readCache ? browserModelCatalogCache(readCache) : standaloneCatalogs
  const visible = useCatalogVisible()
  const labelScope = useMemo(
    () => (connection ? modelLabelScope(connection) : undefined),
    [connection],
  )
  const savedModelName = useSavedLabel(labelScope, harness)
  const [state, setState] = useApplicationState({ key: '', loading: false, error: '' })
  const [refreshVersion, setRefreshVersion] = useApplicationState(0)
  const requestedRefresh = useRef(0)
  const model = harness.model
  const key = scope.key
  const catalog = useSyncExternalStore(
    cachedCatalogs.subscribe,
    () => cachedCatalogs.peek(scope),
    () => null,
  )
  const liveCatalog = useSyncExternalStore(
    cachedCatalogs.subscribe,
    () => cachedCatalogs.peekLive(scope),
    () => null,
  )
  useEffect(() => {
    let stopped = false
    void cachedCatalogs.ensure(scope).then(() => {
      const restored = cachedCatalogs.peek(scope)
      if (!stopped && restored) modelLabels.save(labelScope, harness, restored)
    })
    return () => {
      stopped = true
    }
  }, [key, cachedCatalogs, labelScope])
  useEffect(() => {
    if (!active) return
    if (!visible) return
    let stopped = false
    if (!connected) return
    const refresh = refreshVersion !== requestedRefresh.current
    requestedRefresh.current = refreshVersion
    setState({ key, error: '', loading: refresh || !cachedCatalogs.isFresh(scope) })
    void cachedCatalogs
      .load(
        scope,
        () =>
          request(
            '/api/agents/models',
            { ...input, refresh: refresh || !!scope.accountScoped },
            modelCatalogSchema,
          ),
        refresh,
        scope.accountScoped
          ? undefined
          : () => request('/api/agents/models/cached', input, cachedSchema),
      )
      .then((value) => {
        if (!stopped) modelLabels.save(labelScope, harness, value)
      })
      .catch((error) => {
        if (!stopped) setState({ key, error: String(error), loading: false })
      })
      .finally(() => {
        if (!stopped) setState((previous) => ({ ...previous, loading: false }))
      })
    return () => {
      stopped = true
    }
  }, [active, visible, connected, request, key, cachedCatalogs, refreshVersion])
  return {
    catalog,
    liveCatalog: connected ? liveCatalog : null,
    modelName: modelDisplayName(
      model,
      catalog?.models.find((item) => item.id === model)?.name ?? savedModelName,
    ),
    error: state.key === key ? state.error : '',
    loading: active && visible && connected && (state.key !== key || state.loading),
    refresh: () => setRefreshVersion((version) => version + 1),
  }
}
