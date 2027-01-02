import { useStudioPairedComputers } from './studio-paired-computers'
import { mobileSharedStateStorage } from './shared-state-storage'
import { randomUUID } from 'expo-crypto'
import {
  toggleRuntimePinned,
  createRuntimeClient,
  retainRuntimeConnections,
  mergeAccountInternetConnection,
  isPeerAddress,
  type PeerConfig,
  type PeerRelayProvider,
  runtimeHasCustomName,
  mergeSharedSettings,
  SharedStateSynchronization,
  diffBrowserProfilesToShared,
  projectSharedBrowserProfiles,
  emptySharedBrowserProfiles,
  diffOverviewSectionsToShared,
  projectSharedOverviewSections,
  emptySharedOverviewSections,
  type LocalOverviewSectionsState,
  type BrowserProfile,
  writeRuntimeSnapshotCache,
  releaseRecentRuntimeThreads,
  hydrateOfflineOverview,
  RuntimeMutations,
  recoverableMutation,
  attachmentUploadResultSchema,
  runtimeSnapshotPath,
  learnRuntimeRoutes,
  prefersLocalNetwork,
  reconcileRuntimeRoutes,
  runtimeRouteVersion,
  setLocalNetworkAccess,
  subscribeRuntimeRoutes,
  retryRuntimeSync,
  resetRuntimeNetworkRoutes,
  startRuntimeSync,
  runtimeSyncOnline,
  pendingAgentPresets,
  sharedSettingsIssue,
  decode,
  saveRuntimePairing,
  cancelRuntimePairing,
  recoverRuntimePairings,
  type PairingProof,
  snapshotSchema,
  responses,
  clearRuntimeRequestCache,
  getRuntimeSnapshotTag,
  runtimeRegistrySchema,
  runtimeProfile,
  upsertRuntime,
  removeRuntime,
  loadRuntimeOverviewEffect,
  loadFleetPullOverviewsEffect,
  pullOverviewScope,
  isUnauthorizedRuntimeError,
  sameRuntimeConnection,
  resolveRuntimeTarget,
  verifyRuntimeReplacement,
  type RuntimeConnection,
  type RuntimeSnapshot,
  type RuntimeRegistry,
  type RuntimeProfile,
  type RuntimeOverview,
  type WorkspacePatchResult,
  type Task,
  type Repository,
} from '@dovo/protocol'
import {
  setPeerConnectionsActive,
  setPeerConnectionsAppState,
  setPeerConnectionNetwork,
  forgetPeerConnection,
  peerConnectionVersion,
  subscribePeerConnections,
  connectionReady,
  PEER_BACKGROUND_GRACE_MS,
  replacePeerConnection,
  preparePeerConnection,
  preconnectPeerConnection,
} from './peer-transport'
import { scheduleInBackground, usePowerConstrained } from '../state/power'
import { mobileMutationStorage } from './mutation-storage'
import {
  useMobilePreferences,
  updateMobilePreferences,
  readMobilePreferences,
} from '../preferences/app-preferences'
import {
  optimisticTaskEffect,
  optimisticTaskConfirmed,
  previewTasks,
  type OptimisticTask,
  type TaskPreview,
} from '../state/optimistic-tasks'
import { nativeEffect, mobileWorkflow } from '../state/native-effect'
import { useApplicationState } from '../state/application-state'
import { nextAppForeground, subscribeAppResume } from '../state/app-active'
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { AppState } from 'react-native'
import {
  beginMobileResumeTiming,
  cancelMobileResumeTiming,
  markMobileResume,
  mobileReconnectTrace,
} from '../state/resume-timing'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { classifyConnectionRoute } from './reconnect-metrics'
import {
  clearForgottenAfterExplicitPairing,
  filterForgottenFromRegistry,
  recordForgottenComputer,
  type ForgottenComputerRecord,
} from './forgotten-computers'
import { TransportGenerationTracker } from './transport-generation'
import * as Network from 'expo-network'
import * as SecureStore from 'expo-secure-store'
import { Data, Effect, Result, Schema, Semaphore } from 'effect'
import { mobileReadCache } from './read-cache'
import { startupReadCache, type StartupReadCache } from './offline-startup'
import {
  clientScopeKey,
  sameSyncValue,
  startPolling,
  runClientEffect,
  clientTaskScope,
} from '@dovo/client-runtime'
import { retainOverviewSnapshot, shouldPublishOverview } from './overview-state'
import {
  MOBILE_STORAGE_ERROR_PRIORITY,
  activeStorageIssue,
  updateStorageIssue,
  type MobileStorageErrorSource,
  type StorageErrorMap,
} from './storage-errors'
import { registryKey, restoreRegistry } from '../state/restore-registry'
import { resumeConnection } from './resume-connection'
import { saveRecoveredAccountConnection } from './account-recovery'
import {
  RuntimeValueProvider,
  sameRuntimeFields,
  useRuntime,
  useRuntimeRef,
  useRuntimeSelector,
} from './context'
import type { Runtime } from './context'
export { RuntimeContext, RuntimeValueProvider } from './context'
export { sameRuntimeFields, useRuntime, useRuntimeRef, useRuntimeSelector }
export type { Runtime } from './context'
const empty: RuntimeRegistry = {
  version: 1,
  activeId: null,
  profiles: [],
}
type Call = Runtime['read']
type RuntimeRead = <T extends Schema.Codec<unknown, unknown>>(
  profile: RuntimeProfile,
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean },
) => Promise<T['Type']>
class ConnectionChangedError extends Data.TaggedError('ConnectionChangedError')<{
  readonly message: string
}> {}
type CallEffect = <T extends Schema.Codec<unknown, unknown>>(
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean },
) => Effect.Effect<T['Type'], Error>
export type RuntimeReadEffect = <T extends Schema.Codec<unknown, unknown>>(
  profile: RuntimeProfile,
  path: string,
  input: unknown,
  schema: T,
  method?: string,
  options?: { defer?: boolean },
) => Effect.Effect<T['Type'], Error>
// The opt-in changes where a stream may connect, so the stream restarts with it.
const syncConnectionKey = (connection: RuntimeConnection) =>
  JSON.stringify([connection.address, connection.token, connection.localNetwork])
const initialOverview = (profile: RuntimeProfile): RuntimeOverview => ({
  profile,
  snapshot: null,
  connected: false,
  lastSeen: null,
  error: null,
  pulls: null,
  pullError: null,
})
type TogglePin = (id: string) => Effect.Effect<void, Error>
export const ToggleRuntimePin = createContext<TogglePin | null>(null)

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const accountSession = useRef<string | null>(null)
  const [registry, setRegistry, current] = useApplicationState<RuntimeRegistry>(empty),
    [entries, setEntries, entryRef] = useApplicationState<Record<string, RuntimeOverview>>(
      {},
      (previous, next) => {
        if (
          !previous ||
          Object.keys(previous).length !== Object.keys(next).length ||
          Object.entries(next).some(([id, entry]) => shouldPublishOverview(previous[id], entry))
        )
          return next
        return previous
      },
    ),
    [ready, setReady, readyRef] = useApplicationState(false),
    [recovering, setRecovering] = useApplicationState(true),
    [storageErrors, setStorageErrors] = useApplicationState<
      StorageErrorMap<MobileStorageErrorSource>
    >({}),
    [legacyDraftRuntimeId, setLegacyDraftRuntimeId] = useApplicationState<string | null>(null)
  const setStorageIssue = useCallback(
    (source: MobileStorageErrorSource, message: string | null) =>
      setStorageErrors((current) => updateStorageIssue(current, source, message)),
    [],
  )
  const storageError = useMemo(
    () => activeStorageIssue(storageErrors, MOBILE_STORAGE_ERROR_PRIORITY) ?? '',
    [storageErrors],
  )
  const cacheFailures = useRef(new Map<string, string>())
  const pendingCacheRestore = useRef(new Set<string>())
  const syncCacheError = useCallback(() => {
    setStorageIssue('cache', cacheFailures.current.values().next().value ?? null)
  }, [setStorageIssue])
  const mutationRestoreFailures = useRef(new Map<string, string>())
  const pendingMutationRestore = useRef(new Set<string>())
  const syncMutationRestoreError = useCallback(() => {
    setStorageIssue('mutations', mutationRestoreFailures.current.values().next().value ?? null)
  }, [setStorageIssue])
  const [previews, setPreviews] = useApplicationState<OptimisticTask[]>([])
  const [forgottenComputers, setForgottenComputers, forgottenRef] = useApplicationState<
    ForgottenComputerRecord[]
  >([])
  const transportGenerations = useRef(new TransportGenerationTracker())
  const networkAvailable = useRef(true)
  const wakeSelectedLive = useRef<(() => void) | undefined>(undefined)
  const wakeSelectedFallback = useRef<(() => void) | undefined>(undefined)
  const wakeFleetOverview = useRef<(() => void) | undefined>(undefined)
  const [networkConnected, setNetworkConnected] = useApplicationState(true)
  const mutationRecoveryWorker = useRef<{
    refresh: (connection?: RuntimeConnection) => void
  } | null>(null)
  // `appActive` flushes local caches on any interruption. `appForeground` owns connections and
  // network polling, so an iOS `inactive` prompt does not restart them.
  const [appActive, setAppActive] = useApplicationState(AppState.currentState === 'active')
  const [appForeground, setAppForeground] = useApplicationState(AppState.currentState === 'active')
  const sharedStateSync = useRef<SharedStateSynchronization | null>(null)
  const peerVersion = useSyncExternalStore(
    subscribePeerConnections,
    peerConnectionVersion,
    peerConnectionVersion,
  )
  const routeVersion = useSyncExternalStore(
    subscribeRuntimeRoutes,
    runtimeRouteVersion,
    runtimeRouteVersion,
  )
  const [registryLoaded, setRegistryLoaded, registryWritable] = useApplicationState(false)
  const [restoreAttempt, setRestoreAttempt] = useApplicationState(0)
  const { computerRefresh } = useMobilePreferences()
  const powerConstrained = usePowerConstrained()
  const effectiveComputerRefresh =
    computerRefresh === 'normal' && powerConstrained ? 'reduced' : computerRefresh
  useEffect(() => {
    setPeerConnectionsAppState(AppState.currentState)
    let backgrounded = AppState.currentState === 'background'
    let backgroundedAt = backgrounded ? Date.now() : 0
    let disposed = false
    let networkEventSeq = 0
    let fleetWakeTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleFleetWake = () => {
      if (fleetWakeTimer) clearTimeout(fleetWakeTimer)
      // Let the selected computer claim the first burst before refreshing background fleet summaries.
      fleetWakeTimer = setTimeout(
        () => {
          fleetWakeTimer = undefined
          if (!disposed) wakeFleetOverview.current?.()
        },
        150 + Math.round(Math.random() * 250),
      )
    }
    const recoverOwner = (owner: RuntimeProfile) => {
      if (entryRef.current[owner.id]?.unauthorized) return
      if (
        owner.connection.peer &&
        isPeerAddress(owner.connection.address) &&
        !prefersLocalNetwork(owner.connection)
      ) {
        void preconnectPeerConnection(owner.connection.address).catch(() => {})
      }
      retryRuntimeSync(owner.connection)
    }
    /** Returns true when the network changed and recovery of the open connections started. */
    const updateNetwork = (state: Network.NetworkState) => {
      const wasOnline = networkAvailable.current
      networkAvailable.current = state.isConnected ?? networkAvailable.current
      setNetworkConnected(networkAvailable.current)
      const handover = setPeerConnectionNetwork(state)
      if (handover || (wasOnline && !networkAvailable.current)) resetRuntimeNetworkRoutes()
      if (!handover) return false
      const selected = current.current.profiles.find((item) => item.id === current.current.activeId)
      // Handover invalidates pending negotiation as well as open native sockets.
      // Abort the old sync ticket and reconnect now, rather than refreshing an
      // OPEN socket or waiting for a ticket issued on the previous network.
      for (const owner of current.current.profiles) {
        if (owner.id !== selected?.id && !warmSyncs.current.has(owner.id)) continue
        const retired = transportGenerations.current.retireOnNetworkSwitch(owner.id, {
          transportFailed: true,
          connectionKey: syncConnectionKey(owner.connection),
        })
        warmSyncs.current.get(owner.id)?.advanceGeneration(retired.generation)
        recoverOwner(owner)
      }
      if (selected && !entryRef.current[selected.id]?.unauthorized) {
        wakeSelectedLive.current?.()
        wakeSelectedFallback.current?.()
        sharedStateSync.current?.retry()
      }
      scheduleFleetWake()
      mutationRecoveryWorker.current?.refresh(selected?.connection)
      return true
    }
    const network = Network.addNetworkStateListener((state) => {
      if (disposed) return
      networkEventSeq += 1
      updateNetwork(state)
    })
    // Android may emit its initial native state before this listener is attached.
    // A late initial read must not overwrite a newer handover event.
    const initialNetworkSeq = networkEventSeq
    void Network.getNetworkStateAsync().then(
      (state) => {
        if (!disposed && networkEventSeq === initialNetworkSeq) updateNetwork(state)
      },
      (error: unknown) => console.warn('Could not read the initial network state:', error),
    )
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        backgrounded = true
        backgroundedAt = Date.now()
        cancelMobileResumeTiming()
        setPeerConnectionsAppState(state, scheduleInBackground)
      } else if (state === 'active' && backgrounded) {
        const suspendedMs = Date.now() - backgroundedAt
        backgrounded = false
        const activeOwner = current.current.profiles.find(
          (item) => item.id === current.current.activeId,
        )
        const activeGen = activeOwner
          ? Math.max(1, transportGenerations.current.currentGeneration(activeOwner.id))
          : 1
        beginMobileResumeTiming(classifyConnectionRoute(activeOwner?.connection), activeGen)
        setPeerConnectionsAppState(state)
        // Re-check native network state immediately: iOS can change Wi-Fi/cellular/VPN
        // while the app is suspended without delivering a background listener event.
        if (suspendedMs >= PEER_BACKGROUND_GRACE_MS) resetRuntimeNetworkRoutes()
        const resumeNetworkSeq = networkEventSeq
        resumeConnection({
          readNetwork: () => Network.getNetworkStateAsync(),
          applyNetwork: (currentState) =>
            !disposed && networkEventSeq === resumeNetworkSeq && updateNetwork(currentState),
          wake: () => {
            if (disposed || !networkAvailable.current) return
            const selected = current.current.profiles.find(
              (item) => item.id === current.current.activeId,
            )
            if (!selected || entryRef.current[selected.id]?.unauthorized) return
            // Unlike a forced retry, this keeps a connection attempt younger than 1.5 seconds.
            wakeSelectedLive.current?.()
            sharedStateSync.current?.retry()
            mutationRecoveryWorker.current?.refresh()
          },
        })
      } else {
        setPeerConnectionsAppState(state)
      }
      setAppActive(state === 'active')
      setAppForeground((previous) => nextAppForeground(previous, state))
    })
    return () => {
      disposed = true
      if (fleetWakeTimer) clearTimeout(fleetWakeTimer)
      subscription.remove()
      network.remove()
      setPeerConnectionsActive(false)
    }
  }, [])
  const previewTaskEffect = useCallback(
    <A extends WorkspacePatchResult, E>(
      owner: RuntimeProfile,
      taskId: string,
      changes: TaskPreview,
      request: Effect.Effect<A, E>,
    ) =>
      optimisticTaskEffect(
        {
          id: Symbol(taskId),
          connection: owner.connection,
          taskId,
          changes,
          runtimeInstanceId: entryRef.current[owner.id]?.snapshot?.runtimeInstanceId,
        },
        setPreviews,
        request,
      ),
    [],
  )
  const [mutationVersion, setMutationVersion] = useApplicationState(0)
  const [mutations] = useApplicationState(
    () =>
      new RuntimeMutations(mobileMutationStorage, () =>
        setMutationVersion((version) => version + 1),
      ),
  )
  const [storageLock] = useApplicationState(() => Effect.runSync(Semaphore.make(1)))
  const beforeReplace = useCallback(
    (previous: RuntimeConnection) =>
      mutations
        .assertEmptyEffect(previous)
        .pipe(
          Effect.mapError(
            (error) =>
              new Error(
                `Resolve saved actions before updating this computer connection. ${error.message}`,
              ),
          ),
        ),
    [mutations],
  )
  const sequence = useRef(new Map<string, number>())
  const fleetPending = useRef(
    new Map<
      string,
      {
        connection: RuntimeConnection
        effect: Effect.Effect<void>
      }
    >(),
  )
  const caches = useRef(
    new Map<
      string,
      {
        address: string
        token: string
        cache: StartupReadCache
      }
    >(),
  )
  useEffect(() => {
    const subscription = AppState.addEventListener('memoryWarning', () => {
      for (const { cache } of caches.current.values()) releaseRecentRuntimeThreads(cache)
    })
    return () => subscription.remove()
  }, [])
  const cacheDirty = useRef(new Set<string>())
  const cacheMarks = useRef(
    new Map<
      string,
      {
        connection: RuntimeConnection
        snapshot: RuntimeSnapshot
        tag: string | undefined
        pullsRef: unknown
        writtenAt: number
      }
    >(),
  )
  const cacheFor = useCallback((profile: RuntimeProfile) => {
    let entry = caches.current.get(profile.id)
    if (
      !entry ||
      entry.cache.closed ||
      entry.token !== profile.connection.token ||
      entry.address !== profile.connection.address
    ) {
      cacheMarks.current.delete(profile.id)
      if (entry) {
        clearRuntimeRequestCache({
          address: entry.address,
          token: entry.token,
        })
        void entry.cache.close()
      }
      entry = {
        address: profile.connection.address,
        token: profile.connection.token,
        cache: startupReadCache(mobileReadCache(profile.connection)),
      }
      caches.current.set(profile.id, entry)
    }
    return entry.cache
  }, [])
  const updateEntry = useCallback(
    (profile: RuntimeProfile, update: (entry: RuntimeOverview) => RuntimeOverview) => {
      const saved = current.current.profiles.find((item) => item.id === profile.id)
      if (!saved || !sameRuntimeConnection(saved.connection, profile.connection)) return
      const previous = sameRuntimeConnection(
        entryRef.current[profile.id]?.profile.connection,
        profile.connection,
      )
        ? entryRef.current[profile.id]
        : initialOverview(profile)
      const next = update(previous)
      const entry = retainOverviewSnapshot(previous, {
        ...next,
        snapshot:
          next.snapshot && !mutations.acceptsWorkspaceSnapshot(profile.connection, next.snapshot)
            ? previous.snapshot
            : next.snapshot,
        profile: saved,
      })
      // Keep the exact latest contact time for offline transitions and persistence.
      setEntries((latest) => ({
        ...latest,
        [profile.id]: entry,
      }))
      if (entry.connected && entry.snapshot) {
        const mark = cacheMarks.current.get(profile.id)
        const tag = getRuntimeSnapshotTag(entry.snapshot)
        if (
          !tag ||
          !mark ||
          mark.tag !== tag ||
          mark.snapshot !== entry.snapshot ||
          !sameRuntimeConnection(mark.connection, profile.connection) ||
          (mark.pullsRef !== entry.pulls && !sameSyncValue(mark.pullsRef, entry.pulls)) ||
          Date.now() - mark.writtenAt > 60000
        )
          cacheDirty.current.add(profile.id)
      }
    },
    [mutations],
  )
  const persistEntryEffect = useCallback(
    (id: string) =>
      mobileWorkflow(function* () {
        const entry = entryRef.current[id]
        if (
          !entry?.snapshot ||
          !current.current.profiles.some(
            (item) =>
              item.id === id && sameRuntimeConnection(item.connection, entry.profile.connection),
          )
        )
          return
        const cache = cacheFor(entry.profile)
        const cached = yield* writeRuntimeSnapshotCache(cache, {
          snapshot: entry.snapshot,
          lastSeen: entry.lastSeen,
          pulls: entry.pulls,
        })
        if (caches.current.get(id)?.cache === cache) {
          cacheMarks.current.set(id, {
            connection: entry.profile.connection,
            snapshot: entry.snapshot,
            tag: getRuntimeSnapshotTag(entry.snapshot),
            pullsRef: entry.pulls,
            writtenAt: Date.now(),
          })
        }

        if (cached) {
          yield* mutations.taskCreationsCachedEffect(
            entry.profile.connection,
            cached.workspace.tasks,
            cached,
          )
          yield* mutations.messagesCachedEffect(entry.profile.connection, cached, entry.snapshot)
        }
        const latest = entryRef.current[id]
        if (latest?.snapshot === entry.snapshot && latest.pulls === entry.pulls)
          cacheDirty.current.delete(id)
      }).pipe(Effect.uninterruptible),
    [cacheFor, mutations],
  )
  const persistNowRef = useRef<(() => void) | null>(null)
  const reconciledReceiptKeys = useRef(new Map<string, string>())
  useEffect(() => {
    if (!appActive) return
    const persist = mobileWorkflow(function* () {
      if (!cacheDirty.current.size) return
      const ids = [...cacheDirty.current]
      yield* Effect.forEach(
        ids,
        (id) =>
          Effect.gen(function* () {
            const result = yield* Effect.result(persistEntryEffect(id))
            if (Result.isFailure(result)) {
              cacheDirty.current.add(id)
              cacheFailures.current.set(
                id,
                `Could not save the offline cache. ${result.failure.message}`,
              )
              syncCacheError()
            } else {
              cacheFailures.current.delete(id)
              pendingCacheRestore.current.delete(id)
              syncCacheError()
            }
          }),
        { concurrency: 3, discard: true },
      )
    }).pipe(Effect.uninterruptible)
    const polling = startPolling(persist, {
      interval: 15_000,
      immediate: false,
      onError: () => {},
    })
    persistNowRef.current = polling.refresh
    return () => {
      if (persistNowRef.current === polling.refresh) persistNowRef.current = null
      void runClientEffect(nativeEffect(() => polling.stop()).pipe(Effect.flatMap(() => persist)))
    }
  }, [persistEntryEffect, appActive, syncCacheError])
  const recoverOfflineStorageEffect = useCallback(
    () =>
      Effect.suspend(() => {
        const mutationIds = [...pendingMutationRestore.current]
        const cacheIds = [...pendingCacheRestore.current]
        if (!mutationIds.length && !cacheIds.length) return Effect.void
        return Effect.all(
          [
            Effect.forEach(
              mutationIds,
              (id) =>
                Effect.gen(function* () {
                  const owner = current.current.profiles.find((item) => item.id === id)
                  if (!owner) {
                    pendingMutationRestore.current.delete(id)
                    mutationRestoreFailures.current.delete(id)
                    syncMutationRestoreError()
                    return
                  }
                  const result = yield* Effect.result(mutations.restoreEffect(owner.connection))
                  if (Result.isFailure(result)) {
                    mutationRestoreFailures.current.set(
                      id,
                      `Could not load saved actions. ${result.failure.message}`,
                    )
                    syncMutationRestoreError()
                    return
                  }
                  pendingMutationRestore.current.delete(id)
                  mutationRestoreFailures.current.delete(id)
                  syncMutationRestoreError()
                  mutationRecoveryWorker.current?.refresh(owner.connection)
                }),
              { concurrency: 2, discard: true },
            ),
            Effect.forEach(
              cacheIds,
              (id) =>
                Effect.gen(function* () {
                  const owner = current.current.profiles.find((item) => item.id === id)
                  if (!owner) {
                    pendingCacheRestore.current.delete(id)
                    cacheFailures.current.delete(id)
                    syncCacheError()
                    return
                  }
                  const existing = entryRef.current[id]
                  if (
                    existing &&
                    sameRuntimeConnection(existing.profile.connection, owner.connection) &&
                    (existing.connected || existing.snapshot)
                  ) {
                    pendingCacheRestore.current.delete(id)
                    cacheFailures.current.delete(id)
                    syncCacheError()
                    return
                  }
                  const result = yield* Effect.result(cacheFor(owner).startupSnapshotEffect())
                  if (Result.isFailure(result)) {
                    cacheFailures.current.set(
                      id,
                      `Could not load the offline cache. ${result.failure.message}`,
                    )
                    syncCacheError()
                    return
                  }
                  pendingCacheRestore.current.delete(id)
                  cacheFailures.current.delete(id)
                  syncCacheError()
                  const cached = result.success
                  if (cached)
                    updateEntry(owner, (entry) => hydrateOfflineOverview(entry, cached.value))
                }),
              { concurrency: 2, discard: true },
            ),
          ],
          { concurrency: 2, discard: true },
        )
      }),
    [cacheFor, mutations, syncCacheError, syncMutationRestoreError, updateEntry],
  )
  const persistRegistryEffect = useCallback(
    (next: RuntimeRegistry) =>
      Effect.tryPromise({
        try: () => {
          if (!registryWritable.current)
            throw new Error(
              'Saved computers could not be loaded. Retry loading before pairing or editing connections.',
            )
          return SecureStore.setItemAsync(registryKey, JSON.stringify(next), {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          })
        },
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            for (const profile of [
              ...next.profiles,
              ...(next.pendingPairings ?? []).map((entry) => entry.profile),
            ]) {
              if (profile.connection.peer) preparePeerConnection(profile.connection.peer)
              if (profile.connection.internet)
                preparePeerConnection(profile.connection.internet.peer)
            }
            setRegistry(retainRuntimeConnections(current.current, next))
            setStorageIssue('registry', null)
          }),
        ),
        Effect.tapError((error) => Effect.sync(() => setStorageIssue('registry', String(error)))),
      ),
    [setStorageIssue],
  )
  const changeRegistryEffect = useCallback(
    (change: (value: RuntimeRegistry) => RuntimeRegistry) =>
      storageLock.withPermits(1)(
        mobileWorkflow(function* () {
          const next = yield* Effect.try({
            try: () => decode(runtimeRegistrySchema, change(current.current)),
            catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
          })
          yield* persistRegistryEffect(next)
        }).pipe(Effect.uninterruptible),
      ),
    [storageLock, persistRegistryEffect],
  )
  useEffect(() => {
    const learned = new Map<string, RuntimeConnection>()
    let routeError: string | null = null
    for (const entry of Object.values(entries)) {
      const saved = registry.profiles.find((profile) => profile.id === entry.profile.id)
      if (
        !saved ||
        !entry.connected ||
        !entry.snapshot ||
        !sameRuntimeConnection(saved.connection, entry.profile.connection)
      )
        continue
      try {
        const next = learnRuntimeRoutes(saved.connection, entry.snapshot)
        if (!sameSyncValue(next, saved.connection)) learned.set(saved.id, next)
      } catch (error) {
        routeError ??= error instanceof Error ? error.message : String(error)
      }
    }
    setStorageIssue('routes', routeError)
    if (learned.size)
      void runClientEffect(
        changeRegistryEffect((registry) => ({
          ...registry,
          profiles: registry.profiles.map((profile) => {
            const next = learned.get(profile.id)
            return next &&
              sameRuntimeConnection(profile.connection, next) &&
              next.peer?.relay === profile.connection.peer?.relay &&
              next.localNetwork === profile.connection.localNetwork
              ? { ...profile, connection: next }
              : profile
          }),
        })),
      ).catch(() => undefined)
  }, [entries, registry.profiles, changeRegistryEffect, setStorageIssue])
  const cancelPairing = useCallback(
    (address: string, proof: PairingProof) =>
      runClientEffect(
        storageLock
          .withPermits(1)(
            Effect.suspend(() =>
              cancelRuntimePairing(
                current.current,
                new URL(address).origin,
                proof,
                persistRegistryEffect,
              ),
            ),
          )
          .pipe(Effect.asVoid),
      ),
    [storageLock, persistRegistryEffect],
  )
  const snapshotPending = useRef(
    new Map<
      string,
      { connection: RuntimeConnection; path: string; effect: Effect.Effect<void, Error> }
    >(),
  )
  const refreshProfileEffect = useCallback(
    (profile: RuntimeProfile) =>
      Effect.suspend(() => {
        const path = runtimeSnapshotPath(profile.connection)
        const pending = snapshotPending.current.get(profile.id)
        if (
          pending &&
          pending.path === path &&
          sameRuntimeConnection(pending.connection, profile.connection)
        )
          return pending.effect
        const workspaceCheckpoint = mutations.workspaceRefreshCheckpoint(profile.connection)
        const version = (sequence.current.get(profile.id) ?? 0) + 1
        sequence.current.set(profile.id, version)
        const shared = Effect.runSync(
          Effect.cached(
            createRuntimeClient(profile.connection)
              .requestEffect(path, undefined, snapshotSchema, {
                method: 'GET',
                timeoutMs: 10000,
              })
              .pipe(
                Effect.tap((snapshot) =>
                  Effect.sync(() => {
                    if (
                      sequence.current.get(profile.id) === version &&
                      mutations.acceptsWorkspaceSnapshot(profile.connection, snapshot) &&
                      !(
                        entryRef.current[profile.id]?.snapshot?.runtimeInstanceId ===
                          snapshot.runtimeInstanceId &&
                        (entryRef.current[profile.id]?.snapshot?.revision ?? -1) > snapshot.revision
                      )
                    ) {
                      if (current.current.activeId === profile.id) {
                        mobileReconnectTrace.markFirstSnapshot(
                          Math.max(1, transportGenerations.current.currentGeneration(profile.id)),
                          'http',
                        )
                        markMobileResume('fresh-snapshot', 'http')
                      }
                      mutations.workspaceRefreshed(
                        profile.connection,
                        workspaceCheckpoint,
                        snapshot,
                      )
                      updateEntry(profile, (previous) => ({
                        ...previous,
                        snapshot,
                        connected: true,
                        lastSeen: new Date().toISOString(),
                        error: null,
                        unauthorized: false,
                      }))
                    }
                  }),
                ),
                Effect.tapError((error) =>
                  Effect.sync(() => {
                    if (
                      sequence.current.get(profile.id) === version &&
                      (isUnauthorizedRuntimeError(error) || !runtimeSyncOnline(profile.connection))
                    )
                      updateEntry(profile, (previous) => ({
                        ...previous,
                        connected: false,
                        error: error.message,
                        unauthorized: isUnauthorizedRuntimeError(error),
                      }))
                  }),
                ),
                Effect.asVoid,
                Effect.ensuring(
                  Effect.sync(() => {
                    if (snapshotPending.current.get(profile.id)?.effect === shared)
                      snapshotPending.current.delete(profile.id)
                  }),
                ),
              ),
          ),
        )
        snapshotPending.current.set(profile.id, {
          connection: profile.connection,
          path,
          effect: shared,
        })
        return shared
      }),
    [updateEntry, mutations],
  )
  const workspaceRefreshWorker = useRef<ReturnType<typeof startPolling> | null>(null)
  useEffect(() => {
    if (!ready || !appForeground) return
    const worker = startPolling(
      Effect.suspend(() =>
        Effect.forEach(
          registry.profiles,
          (owner) =>
            networkAvailable.current &&
            mutations.requiresWorkspaceRefresh(owner.connection) &&
            !runtimeSyncOnline(owner.connection) &&
            !entryRef.current[owner.id]?.unauthorized
              ? refreshProfileEffect(owner)
              : Effect.void,
          { concurrency: 4, discard: true },
        ),
      ),
      { interval: 5000, backoff: 60000, onError: () => {} },
    )
    workspaceRefreshWorker.current = worker
    return () => {
      workspaceRefreshWorker.current = null
      void worker.stop()
    }
  }, [ready, appForeground, registry.profiles, mutations, refreshProfileEffect])
  useEffect(() => {
    workspaceRefreshWorker.current?.refresh()
  }, [mutationVersion])
  const refreshProfile = useCallback(
    (profile: RuntimeProfile) => runClientEffect(refreshProfileEffect(profile)),
    [refreshProfileEffect],
  )
  const pullOverviewReads = useRef(new Map<string, { at: number; scope: string }>())
  const refreshOverviewEffect = useCallback(
    (profile: RuntimeProfile): Effect.Effect<void> =>
      Effect.suspend(() => {
        const pending = fleetPending.current.get(profile.id)
        // A same-token address change must not join a read still bound to the old route.
        if (pending && sameRuntimeConnection(pending.connection, profile.connection))
          return pending.effect
        const version = (sequence.current.get(profile.id) ?? 0) + 1
        sequence.current.set(profile.id, version)
        const shared = Effect.runSync(
          Effect.cached(
            loadRuntimeOverviewEffect(
              profile,
              entryRef.current[profile.id],
              (next) => {
                if (sequence.current.get(profile.id) === version) updateEntry(profile, () => next)
              },
              current.current.activeId !== profile.id,
              false,
              { loadPulls: false },
            ).pipe(
              Effect.tap((next) =>
                Effect.sync(() => {
                  updateEntry(profile, (previous) =>
                    sequence.current.get(profile.id) === version
                      ? next
                      : {
                          ...previous,
                          pulls: next.pulls,
                          pullError: next.pullError,
                        },
                  )
                }),
              ),
              Effect.asVoid,
              Effect.ensuring(
                Effect.sync(() => {
                  if (fleetPending.current.get(profile.id)?.effect === shared)
                    fleetPending.current.delete(profile.id)
                }),
              ),
            ),
          ),
        )
        fleetPending.current.set(profile.id, {
          connection: profile.connection,
          effect: shared,
        })
        return shared
      }),
    [updateEntry],
  )
  const refreshAllEffect = useCallback(
    (includeActive = true) =>
      Effect.gen(function* () {
        yield* Effect.forEach(
          current.current.profiles.filter(
            (item) => includeActive || item.id !== current.current.activeId,
          ),
          (profile) => refreshOverviewEffect(profile),
          { concurrency: 3, discard: true },
        )
        const entries = current.current.profiles.flatMap((profile) => {
          const entry = entryRef.current[profile.id]
          return entry && sameRuntimeConnection(entry.profile.connection, profile.connection)
            ? [entry]
            : []
        })
        const scope = (entry: RuntimeOverview, repositories: readonly Repository[]) =>
          JSON.stringify([entry.profile.connection, pullOverviewScope(repositories)])
        const scopes = new Map<string, string>()
        yield* loadFleetPullOverviewsEffect(
          entries,
          (value) => {
            const previous = entryRef.current[value.profile.id]
            if (
              !previous?.snapshot ||
              !value.snapshot ||
              !sameRuntimeConnection(previous.profile.connection, value.profile.connection) ||
              pullOverviewScope(previous.snapshot.workspace.repositories) !==
                pullOverviewScope(value.snapshot.workspace.repositories)
            )
              return
            const selectedScope = scopes.get(value.profile.id)
            if (!selectedScope) pullOverviewReads.current.delete(value.profile.id)
            if (selectedScope && !value.pullError)
              pullOverviewReads.current.set(value.profile.id, {
                at: Date.now(),
                scope: selectedScope,
              })
            updateEntry(value.profile, (previous) => ({
              ...previous,
              pulls: value.pulls,
              pullError: value.pullError,
            }))
          },
          (entry, repositories) => {
            const selectedScope = scope(entry, repositories)
            scopes.set(entry.profile.id, selectedScope)
            const previous = pullOverviewReads.current.get(entry.profile.id)
            return (
              includeActive ||
              previous?.scope !== selectedScope ||
              Date.now() - previous.at >= 5 * 60_000
            )
          },
        )
      }),
    [refreshOverviewEffect, updateEntry],
  )
  const refreshAll = useCallback(() => runClientEffect(refreshAllEffect()), [refreshAllEffect])
  const profile = registry.profiles.find((item) => item.id === registry.activeId) ?? null
  const selectedPeerAddress =
    profile?.connection.peer &&
    isPeerAddress(profile.connection.address) &&
    !prefersLocalNetwork(profile.connection)
      ? profile.connection.address
      : undefined
  useEffect(() => {
    if (!appForeground || !selectedPeerAddress || !registryLoaded) return
    void preconnectPeerConnection(selectedPeerAddress).catch((error: unknown) => {
      // Normal requests publish connection status; retain the warmup failure for diagnostics.
      console.warn('Selected computer connection warmup failed:', error)
    })
  }, [appForeground, selectedPeerAddress, registryLoaded])
  const connection = profile?.connection ?? null
  const active =
    profile && sameRuntimeConnection(entries[profile.id]?.profile.connection, profile.connection)
      ? entries[profile.id]
      : undefined
  const refreshEffect = useCallback(() => {
    return mobileWorkflow(function* () {
      yield* recoverOfflineStorageEffect()
      if (profile) {
        sharedStateSync.current?.retry()
        retryRuntimeSync(profile.connection)
        yield* refreshProfileEffect(profile)
      }
    })
  }, [profile, refreshProfileEffect, recoverOfflineStorageEffect])
  const connectEffect = useCallback(
    (
      value: RuntimeConnection,
      name?: string,
      proof?: PairingProof,
      replaceId?: string,
      claimAddress?: string,
    ) => {
      return mobileWorkflow(function* () {
        if (!registryWritable.current)
          return yield* Effect.fail(
            new Error(
              'Saved computers could not be loaded. Retry loading before pairing or editing connections.',
            ),
          )
        let snapshot: RuntimeSnapshot | undefined
        if (proof || value.accountSession) {
          // Verify identity and learn routes without downloading the computer's history.
          snapshot = yield* createRuntimeClient(value).requestEffect(
            '/api/snapshot?scope=overview',
            undefined,
            snapshotSchema,
            { method: 'GET' },
          )
          value = learnRuntimeRoutes(value, snapshot)
        }
        const previous = current.current.profiles.find((item) =>
          replaceId
            ? item.id === replaceId
            : !!value.runtimeId && item.connection.runtimeId === value.runtimeId,
        )
        if (replaceId && (!previous || !proof))
          return yield* Effect.fail(
            new Error('Select a saved computer and pair its new address before replacing it.'),
          )
        const next = {
          ...runtimeProfile(
            mergeAccountInternetConnection(previous?.connection, value),
            name || previous?.name,
          ),
          nameIsCustom: name?.trim() ? true : previous ? runtimeHasCustomName(previous) : false,
          ...(previous ? { id: previous.id } : {}),
        }
        // Saving overwrites the profile with this ID, which may be an unrelated computer first
        // paired at the same address. Prove it is the same server before pairing is confirmed.
        const replaced = current.current.profiles.find((item) => item.id === next.id)
        if (snapshot && replaced) verifyRuntimeReplacement(replaced.connection, value, snapshot)
        if (previous && !sameRuntimeConnection(previous.connection, next.connection))
          yield* beforeReplace(previous.connection)
        yield* refreshProfileEffect(next)
        if (proof)
          yield* storageLock.withPermits(1)(
            Effect.suspend(() => {
              if (value.accountSession && accountSession.current !== value.accountSession)
                return Effect.fail(new Error('Account changed while connecting. Sign in again.'))
              const savedProfile = current.current.profiles.find((item) => item.id === next.id)
              if (
                previous &&
                (!savedProfile ||
                  !sameRuntimeConnection(savedProfile.connection, previous.connection))
              )
                return Effect.fail(
                  new Error('Computer connection changed while connecting. Try again.'),
                )
              return saveRuntimePairing(
                current.current,
                {
                  profile: next,
                  proof,
                  ...(claimAddress ? { claimAddress: new URL(claimAddress).origin } : {}),
                },
                persistRegistryEffect,
                beforeReplace,
                () => Effect.sync(() => current.current),
              )
            }),
          )
        else
          yield* changeRegistryEffect((saved) => {
            if (value.accountSession && accountSession.current !== value.accountSession)
              throw new Error('Account changed while connecting. Sign in again.')
            const current = saved.profiles.find((item) => item.id === next.id)
            if (
              previous &&
              (!current || !sameRuntimeConnection(current.connection, previous.connection))
            )
              throw new Error('Computer connection changed while connecting. Try again.')
            return upsertRuntime(saved, next)
          })
        yield* Effect.sync(() => {
          const cleared = clearForgottenAfterExplicitPairing(forgottenRef.current, {
            profileId: next.id,
            runtimeId: next.connection.runtimeId,
            pairingCodeVerified: Boolean(proof || value.token),
            deviceAuthorized: Boolean(value.token),
          })
          if (cleared.length !== forgottenRef.current.length) {
            setForgottenComputers(cleared)
            void AsyncStorage.setItem('dovo.mobile.forgotten-computers.v1', JSON.stringify(cleared))
          }
        })
        yield* refreshOverviewEffect(next)
      })
    },
    [
      changeRegistryEffect,
      refreshProfileEffect,
      refreshOverviewEffect,
      storageLock,
      persistRegistryEffect,
      beforeReplace,
    ],
  )
  const syncAccountSession = useCallback(
    (session: string | null) => {
      accountSession.current = session
      if (
        !current.current.profiles.some(
          (profile) =>
            (profile.connection.accountSession && profile.connection.accountSession !== session) ||
            (profile.connection.internet && profile.connection.internet.session !== session),
        )
      )
        return Promise.resolve()
      return runClientEffect(
        Effect.gen(function* () {
          // A revoked account must not strand durable actions behind a removed profile.
          for (const profile of current.current.profiles)
            if (
              (profile.connection.accountSession &&
                profile.connection.accountSession !== session) ||
              (profile.connection.internet && profile.connection.internet.session !== session)
            )
              yield* mutations.assertEmptyEffect(profile.connection)
          let removed: RuntimeProfile[] = []
          yield* changeRegistryEffect((saved) => {
            let changed = false
            removed = []
            const profiles = saved.profiles.flatMap((profile) => {
              if (
                profile.connection.accountSession &&
                profile.connection.accountSession !== session
              ) {
                forgetPeerConnection(profile.connection.address)
                changed = true
                removed.push(profile)
                return []
              }
              if (profile.connection.internet && profile.connection.internet.session !== session) {
                forgetPeerConnection(profile.connection.internet.address)
                changed = true
                return [{ ...profile, connection: { ...profile.connection, internet: undefined } }]
              }
              return [profile]
            })
            return changed
              ? {
                  ...saved,
                  profiles,
                  activeId: profiles.some((item) => item.id === saved.activeId)
                    ? saved.activeId
                    : (profiles[0]?.id ?? null),
                }
              : saved
          })
          if (!removed.length) return
          // Account-managed computers leave no offline workspace data behind. Computers that only
          // lose their internet fallback keep their independently paired cache.
          const remaining = { ...entryRef.current }
          for (const profile of removed) delete remaining[profile.id]
          setEntries(remaining)
          const failures: string[] = []
          for (const profile of removed) {
            clearRuntimeRequestCache(profile.connection)
            const cleared = yield* Effect.result(cacheFor(profile).clearEffect())
            caches.current.delete(profile.id)
            cacheDirty.current.delete(profile.id)
            cacheMarks.current.delete(profile.id)
            cacheFailures.current.delete(profile.id)
            pendingCacheRestore.current.delete(profile.id)
            mutationRestoreFailures.current.delete(profile.id)
            pendingMutationRestore.current.delete(profile.id)
            if (Result.isFailure(cleared))
              failures.push(`${profile.name}: ${cleared.failure.message}`)
          }
          syncCacheError()
          syncMutationRestoreError()
          if (failures.length)
            return yield* Effect.fail(
              new Error(
                `Signed out, but saved offline data could not be deleted. ${failures.join(' · ')}`,
              ),
            )
          setStorageIssue('signOutCleanup', null)
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => setStorageIssue('signOutCleanup', error.message)),
          ),
        ),
      )
    },
    [
      changeRegistryEffect,
      mutations,
      cacheFor,
      setStorageIssue,
      syncCacheError,
      syncMutationRestoreError,
    ],
  )
  const recoverAccountConnection = useCallback(
    async (previous: RuntimeProfile, incoming: RuntimeConnection, signal: AbortSignal) => {
      let committed = false
      const address = incoming.peer ? preparePeerConnection(incoming.peer) : incoming.address
      try {
        signal.throwIfAborted()
        // Verify the new credential over its own encrypted route before saving it.
        const snapshot = await createRuntimeClient(incoming).request(
          '/api/snapshot?scope=overview',
          undefined,
          snapshotSchema,
          { method: 'GET', signal },
        )
        if (snapshot.runtimeId !== incoming.runtimeId)
          throw new Error('This connection belongs to a different computer')
        // The directory's identity must also match the saved computer before edits are renewed.
        const verified = verifyRuntimeReplacement(previous.connection, incoming, snapshot)
        let next = saveRecoveredAccountConnection(
          current.current,
          previous,
          verified,
          accountSession.current,
        ).profiles.find((item) => item.id === previous.id)
        if (!next) throw new Error('Computer is no longer saved')
        const replacement = next.connection
        const commit = Effect.suspend(() => {
          signal.throwIfAborted()
          const recovered = saveRecoveredAccountConnection(
            current.current,
            previous,
            verified,
            accountSession.current,
          )
          next = recovered.profiles.find((item) => item.id === previous.id)
          return persistRegistryEffect(recovered)
        })
        await runClientEffect(
          // Pairing recovery uses the same order: registry lock, then journal locks.
          storageLock.withPermits(1)(
            mutations.renewConnectionEffect(previous.connection, replacement, commit),
          ),
        )
        committed = true
        clearRuntimeRequestCache(previous.connection)
        if (next)
          updateEntry(next, (entry) => ({
            ...entry,
            snapshot,
            connected: true,
            lastSeen: new Date().toISOString(),
            error: null,
            unauthorized: false,
          }))
        const oldPeer =
          previous.connection.internet?.address ??
          (previous.connection.accountSession ? previous.connection.address : undefined)
        if (oldPeer && oldPeer !== address) forgetPeerConnection(oldPeer)
      } finally {
        const retained = current.current.profiles.some(
          (profile) =>
            profile.connection.token === incoming.token ||
            profile.connection.internet?.token === incoming.token,
        )
        if (!committed && !retained) {
          // Retire the unused credential when reachable, without delaying another recovery.
          const cleanup = new AbortController()
          const deadline = setTimeout(() => cleanup.abort(), 4000)
          try {
            await createRuntimeClient(incoming)
              .request('/api/devices/revoke-self', {}, responses.ok, { signal: cleanup.signal })
              .catch(() => undefined)
          } finally {
            clearTimeout(deadline)
          }
          if (previous.connection.accountSession)
            await runClientEffect(mutations.discardEffect(incoming)).catch(() => undefined)
        }
        if (
          !committed &&
          !current.current.profiles.some(
            (profile) =>
              profile.connection.address === address ||
              profile.connection.internet?.address === address,
          )
        )
          forgetPeerConnection(address)
      }
    },
    [mutations, storageLock, persistRegistryEffect, updateEntry],
  )
  const selectRuntimeEffect = useCallback(
    (id: string) => {
      return mobileWorkflow(function* () {
        yield* changeRegistryEffect((saved) => {
          if (!saved.profiles.some((item) => item.id === id))
            throw new Error('This computer is no longer saved')
          return {
            ...saved,
            activeId: id,
          }
        })
      })
    },
    [changeRegistryEffect],
  )
  const forgetRuntimeEffect = useCallback(
    (id: string) => {
      return mobileWorkflow(function* () {
        const profile = current.current.profiles.find((item) => item.id === id)
        if (profile) yield* mutations.assertEmptyEffect(profile.connection)
        if (profile) clearRuntimeRequestCache(profile.connection)
        yield* changeRegistryEffect((saved) => {
          const latest = saved.profiles.find((item) => item.id === id)
          if (profile && latest && !sameSyncValue(profile.connection, latest.connection))
            throw new Error(
              'Computer connection changed. Review its saved actions before forgetting it.',
            )
          return removeRuntime(saved, id)
        })
        if (profile) {
          const updatedForgotten = recordForgottenComputer(
            forgottenRef.current,
            profile,
            entryRef.current[id]?.snapshot?.runtimeId,
          )
          setForgottenComputers(updatedForgotten)
          void AsyncStorage.setItem(
            'dovo.mobile.forgotten-computers.v1',
            JSON.stringify(updatedForgotten),
          )
          transportGenerations.current.remove(id)
        }
        const next = {
          ...entryRef.current,
        }
        delete next[id]
        setEntries(next)
        if (profile) yield* cacheFor(profile).clearEffect()
        caches.current.delete(id)
        cacheDirty.current.delete(id)
        cacheMarks.current.delete(id)
        cacheFailures.current.delete(id)
        pendingCacheRestore.current.delete(id)
        mutationRestoreFailures.current.delete(id)
        pendingMutationRestore.current.delete(id)
        syncCacheError()
        syncMutationRestoreError()
        // After the local removal is durable, retire this phone's credential on the computer so
        // forgotten phones don't linger as trusted devices.
        const revoked = profile
          ? yield* createRuntimeClient(profile.connection)
              .requestEffect('/api/devices/revoke-self', {}, responses.ok, {
                method: 'POST',
                timeoutMs: 4000,
              })
              .pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }))
          : true
        if (profile) {
          forgetPeerConnection(profile.connection.address)
          if (profile.connection.internet) forgetPeerConnection(profile.connection.internet.address)
        }
        return revoked
      })
    },
    [changeRegistryEffect, cacheFor, mutations, syncCacheError, syncMutationRestoreError],
  )
  const togglePin = useCallback(
    (id: string) => changeRegistryEffect((saved) => toggleRuntimePinned(saved, id)),
    [changeRegistryEffect],
  )
  const renameRuntimeEffect = useCallback(
    (id: string, name: string) => {
      return mobileWorkflow(function* () {
        if (!name.trim()) return yield* Effect.fail(new Error('Enter a computer name'))
        yield* changeRegistryEffect((saved) => ({
          ...saved,
          profiles: saved.profiles.map((item) =>
            item.id === id
              ? {
                  ...item,
                  name: name.trim(),
                  nameIsCustom: true,
                }
              : item,
          ),
        }))
      })
    },
    [changeRegistryEffect],
  )
  const disconnectEffect = useCallback(() => {
    return mobileWorkflow(function* () {
      const active = current.current.profiles.find((item) => item.id === current.current.activeId)
      if (active) clearRuntimeRequestCache(active.connection)
      yield* changeRegistryEffect((saved) => ({
        ...saved,
        activeId: null,
      }))
    })
  }, [changeRegistryEffect])
  const upgradeInternetEffect = useCallback(
    (id: string, previous: RuntimeConnection, peer: PeerConfig) =>
      mobileWorkflow(function* () {
        const profile = current.current.profiles.find((item) => item.id === id)
        if (!profile || !sameRuntimeConnection(profile.connection, previous))
          return yield* Effect.fail(new Error('This computer connection changed. Try again.'))
        yield* beforeReplace(previous)
        const address = preparePeerConnection(peer)
        const connection = { ...previous, address, peer, alternateAddresses: undefined }
        let committed = false
        yield* mobileWorkflow(function* () {
          // Prove the new path works with the existing token before replacing the saved route.
          const snapshot = yield* createRuntimeClient(connection).requestEffect(
            '/api/snapshot?scope=overview',
            undefined,
            snapshotSchema,
            { method: 'GET', timeoutMs: 30000 },
          )
          // A known computer must report the same identity over its new route.
          const verified = verifyRuntimeReplacement(previous, connection, snapshot)
          yield* beforeReplace(previous)
          yield* changeRegistryEffect((saved) => {
            const current = saved.profiles.find((item) => item.id === id)
            if (!current || !sameRuntimeConnection(current.connection, previous))
              throw new Error('This computer connection changed. Try again.')
            return {
              ...saved,
              profiles: saved.profiles.map((item) =>
                item.id === id ? { ...item, connection: verified } : item,
              ),
            }
          }).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                committed = true
              }),
            ),
            Effect.uninterruptible,
          )
          clearRuntimeRequestCache(previous)
          updateEntry({ ...profile, connection: verified }, (entry) => ({
            ...entry,
            snapshot,
            connected: true,
            error: null,
            unauthorized: false,
          }))
        }).pipe(
          Effect.onError(() =>
            Effect.sync(() => {
              if (!committed) forgetPeerConnection(address)
            }),
          ),
        )
      }),
    [beforeReplace, changeRegistryEffect, updateEntry],
  )
  const setLocalNetworkEffect = useCallback(
    (id: string, enabled: boolean) =>
      mobileWorkflow(function* () {
        const previous = current.current.profiles.find((item) => item.id === id)?.connection
        if (!previous) return yield* Effect.fail(new Error('This computer is no longer saved'))
        const next = yield* Effect.try({
          try: () => setLocalNetworkAccess(previous, enabled),
          catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        })
        // Requests must leave the local network at once, even while secure storage is slow.
        reconcileRuntimeRoutes(previous, next)
        yield* changeRegistryEffect((saved) => ({
          ...saved,
          profiles: saved.profiles.map((item) =>
            item.id === id && sameRuntimeConnection(item.connection, previous)
              ? { ...item, connection: setLocalNetworkAccess(item.connection, enabled) }
              : item,
          ),
        })).pipe(Effect.tapError(() => Effect.sync(() => reconcileRuntimeRoutes(next, previous))))
      }),
    [changeRegistryEffect],
  )
  const setPeerRelayEffect = useCallback(
    (id: string, relay: PeerRelayProvider | undefined) =>
      mobileWorkflow(function* () {
        const profile = current.current.profiles.find((item) => item.id === id)
        if (!profile?.connection.peer || !isPeerAddress(profile.connection.address))
          return yield* Effect.fail(new Error('Relay settings require an internet pairing'))
        const peer = { ...profile.connection.peer, relay }
        yield* changeRegistryEffect((saved) => ({
          ...saved,
          profiles: saved.profiles.map((item) =>
            item.id === id && sameRuntimeConnection(item.connection, profile.connection)
              ? { ...item, connection: { ...item.connection, peer } }
              : item,
          ),
        }))
        replacePeerConnection(peer)
      }),
    [changeRegistryEffect],
  )
  // Bind every caller to the selected host. An async action can never continue on a new host.
  const readEffect = useCallback<CallEffect>(
    (path, input, schema, method, options) =>
      Effect.suspend(() => {
        if (!profile)
          return Effect.fail(
            new ConnectionChangedError({
              message: 'Connect a computer first',
            }),
          )
        // Replacing the address with the same device token still retires this captured route.
        const valid = () =>
          current.current.activeId === profile.id
            ? resolveRuntimeTarget(current.current.profiles, profile)
            : undefined
        const changed = () =>
          new ConnectionChangedError({
            message: 'The selected computer changed. Try the action again.',
          })
        const target = valid()
        if (!target) return Effect.fail(changed())
        return (
          options?.defer
            ? mutations.enqueueEffect(target.connection, path, input, schema, method)
            : mutations.requestEffect(target.connection, path, input, schema, method)
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (recoverableMutation(path, method))
                mutationRecoveryWorker.current?.refresh(target.connection)
            }),
          ),
          Effect.flatMap((result) => (valid() ? Effect.succeed(result) : Effect.fail(changed()))),
        )
      }),
    [profile, mutations],
  )
  const read = useCallback<Call>(
    (path, input, schema, method, options) =>
      runClientEffect(readEffect(path, input, schema, method, options), options?.signal),
    [readEffect],
  )
  // Collection operations retain their owner even when the selected computer changes.
  const readRuntimeEffect = useCallback<RuntimeReadEffect>(
    (owner, path, input, schema, method, options) =>
      Effect.suspend(() => {
        const valid = () => resolveRuntimeTarget(current.current.profiles, owner)
        const changed = () =>
          new ConnectionChangedError({
            message: 'This computer connection changed. Refresh the collection.',
          })
        const target = valid()
        if (!target) return Effect.fail(changed())
        return (
          options?.defer
            ? mutations.enqueueEffect(target.connection, path, input, schema, method)
            : mutations.requestEffect(target.connection, path, input, schema, method)
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (recoverableMutation(path, method))
                mutationRecoveryWorker.current?.refresh(target.connection)
            }),
          ),
          Effect.flatMap((result) => (valid() ? Effect.succeed(result) : Effect.fail(changed()))),
        )
      }),
    [mutations],
  )
  const readRuntime = useCallback<RuntimeRead>(
    (...args) => runClientEffect(readRuntimeEffect(...args)),
    [readRuntimeEffect],
  )
  const callEffect = useCallback<CallEffect>(
    (path, input, schema, method, options) =>
      readEffect(path, input, schema, method, options).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (profile) mutationRecoveryWorker.current?.refresh(profile.connection)
            // Live snapshots carry committed workspace changes; older runtimes do not broadcast
            // defaults/organization saves over live sync, so always refresh after those writes.
            const needsDefaultsRefresh =
              path === '/api/agents/settings/save' ||
              path === '/api/agents/settings/organization' ||
              path === '/api/agents/models/preference' ||
              path === '/api/agents/models/reset' ||
              path === '/api/agents/presets/apply'
            if (
              profile &&
              !options?.defer &&
              (needsDefaultsRefresh || !runtimeSyncOnline(profile.connection))
            )
              void runClientEffect(refreshProfileEffect(profile)).catch(() => undefined)
          }),
        ),
      ),
    [readEffect, profile, refreshProfileEffect],
  )
  useEffect(() => {
    if (!ready || recovering || !appForeground) return
    // A computer with a weak connection must not hold up another computer's outbox.
    const workers = registry.profiles.map((owner) => ({
      owner,
      worker: startPolling(mutations.recoverEffect(owner.connection), {
        enabled: () =>
          networkAvailable.current &&
          mutations.status(owner.connection).pending > 0 &&
          !entryRef.current[owner.id]?.unauthorized,
        interval: 2000,
        backoff: 60000,
        onError: () => {},
      }),
    }))
    mutationRecoveryWorker.current = {
      refresh: (connection) => {
        for (const { owner, worker } of workers)
          if (!connection || sameRuntimeConnection(owner.connection, connection)) worker.refresh()
      },
    }
    return () => {
      mutationRecoveryWorker.current = null
      for (const { worker } of workers) void worker.stop()
    }
  }, [ready, recovering, appForeground, registry.profiles, mutations])
  const call = useCallback<Call>(
    (path, input, schema, method, options) =>
      runClientEffect(callEffect(path, input, schema, method, options), options?.signal),
    [callEffect],
  )
  useEffect(() => {
    let disposed = false
    const commands = clientTaskScope()
    const restore = mobileWorkflow(function* () {
      const { registry: restored, draftRuntimeId } = yield* restoreRegistry({
        getItem: (key) => SecureStore.getItemAsync(key),
        setItem: (key, value) =>
          SecureStore.setItemAsync(key, value, {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          }),
        removeItem: (key) => SecureStore.deleteItemAsync(key),
      })
      const rawForgotten = yield* Effect.tryPromise(() =>
        AsyncStorage.getItem('dovo.mobile.forgotten-computers.v1'),
      ).pipe(Effect.catch(() => Effect.succeed(null)))
      let restoredForgotten: ForgottenComputerRecord[] = []
      if (rawForgotten) {
        try {
          const parsed = JSON.parse(rawForgotten)
          if (Array.isArray(parsed)) restoredForgotten = parsed
        } catch {
          restoredForgotten = []
        }
      }
      if (!disposed) setForgottenComputers(restoredForgotten)
      const saved = filterForgottenFromRegistry(restored, restoredForgotten)
      if (!disposed) setLegacyDraftRuntimeId(draftRuntimeId)
      if (disposed) return
      for (const profile of [
        ...saved.profiles,
        ...(saved.pendingPairings ?? []).map((entry) => entry.profile),
      ]) {
        if (profile.connection.peer) preparePeerConnection(profile.connection.peer)
        if (profile.connection.internet) preparePeerConnection(profile.connection.internet.peer)
      }
      setRegistry(retainRuntimeConnections(current.current, saved))
      setRegistryLoaded(true)
      setStorageIssue('registry', null)
      const restoreCache = (profile: RuntimeProfile) =>
        mobileWorkflow(function* () {
          yield* mutations.restoreEffect(profile.connection).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                pendingMutationRestore.current.delete(profile.id)
                mutationRestoreFailures.current.delete(profile.id)
                syncMutationRestoreError()
              }),
            ),
            Effect.catch((error) =>
              Effect.sync(() => {
                if (!disposed) {
                  pendingMutationRestore.current.add(profile.id)
                  mutationRestoreFailures.current.set(
                    profile.id,
                    `Could not load saved actions. ${error.message}`,
                  )
                  syncMutationRestoreError()
                }
              }),
            ),
          )
          mutationRecoveryWorker.current?.refresh(profile.connection)
          if (entryRef.current[profile.id]?.connected) {
            pendingCacheRestore.current.delete(profile.id)
            cacheFailures.current.delete(profile.id)
            syncCacheError()
            return
          }
          const cached = yield* cacheFor(profile).startupSnapshotEffect()
          pendingCacheRestore.current.delete(profile.id)
          cacheFailures.current.delete(profile.id)
          syncCacheError()
          if (!cached || disposed) return
          updateEntry(profile, (entry) => hydrateOfflineOverview(entry, cached.value))
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (!disposed) {
                pendingCacheRestore.current.add(profile.id)
                cacheFailures.current.set(
                  profile.id,
                  `Could not load the offline cache. ${error.message}`,
                )
                syncCacheError()
              }
            }),
          ),
        )
      const active = saved.profiles.find((profile) => profile.id === saved.activeId)
      yield* Effect.all(
        [
          (active ? restoreCache(active) : Effect.void).pipe(
            Effect.tap(() => Effect.sync(() => !disposed && setReady(true))),
          ),
          Effect.forEach(
            saved.profiles.filter((profile) => profile.id !== active?.id),
            restoreCache,
            { concurrency: 2, discard: true },
          ),
        ],
        { concurrency: 2, discard: true },
      )
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (!disposed) setStorageIssue('registry', error.message)
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (!disposed) setReady(true)
        }),
      ),
    )
    void commands.run(restore)
    return () => {
      disposed = true
      void commands.stop()
    }
  }, [
    cacheFor,
    updateEntry,
    persistRegistryEffect,
    restoreAttempt,
    mutations,
    setStorageIssue,
    syncCacheError,
    syncMutationRestoreError,
  ])
  useEffect(() => {
    if (!registryLoaded) return
    const commands = clientTaskScope()
    const recover = storageLock
      .withPermits(1)(
        Effect.suspend(() =>
          recoverRuntimePairings(current.current, persistRegistryEffect, beforeReplace),
        ),
      )
      .pipe(
        Effect.tap(() => Effect.sync(() => setStorageIssue('pairingRecovery', null))),
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.sync(() => setStorageIssue('pairingRecovery', error.message)),
        ),
        // A pairing rotated while the app was killed must settle before the first snapshot
        // read, so the stale registry never produces a spurious error.
        Effect.ensuring(Effect.sync(() => setRecovering(false))),
      )
    void commands.run(recover)
    const unsubscribe = subscribeAppResume(() => {
      void commands.run(recover)
      if (pendingCacheRestore.current.size || pendingMutationRestore.current.size)
        void commands.run(recoverOfflineStorageEffect())
    })
    return () => {
      unsubscribe()
      void commands.stop()
    }
  }, [
    registryLoaded,
    storageLock,
    persistRegistryEffect,
    beforeReplace,
    setStorageIssue,
    recoverOfflineStorageEffect,
  ])
  const warmSyncs = useRef(
    new Map<
      string,
      {
        connectionKey: string
        live: ReturnType<typeof startRuntimeSync>
        advanceGeneration: (generation: number) => void
        wakeFallback: () => void
        stop: () => void
      }
    >(),
  )
  useEffect(() => {
    return () => {
      for (const entry of warmSyncs.current.values()) entry.stop()
      warmSyncs.current.clear()
      wakeSelectedLive.current = undefined
      wakeSelectedFallback.current = undefined
    }
  }, [])
  useEffect(() => {
    const stopAll = () => {
      for (const entry of warmSyncs.current.values()) entry.stop()
      warmSyncs.current.clear()
      wakeSelectedLive.current = undefined
      wakeSelectedFallback.current = undefined
    }
    // Connect while disk restoration runs. A live baseline must not wait for saved history.
    if (!registryLoaded || recovering || !appForeground) {
      stopAll()
      return
    }
    // Keep the active computer warm while foregrounded. Extra paired computers only stay warm
    // in "normal" refresh mode when the device is not power or thermally constrained.
    const targets: RuntimeProfile[] = []
    if (profile) targets.push(profile)
    if (effectiveComputerRefresh === 'normal') {
      for (const owner of registry.profiles) {
        if (targets.length >= 4) break
        if (owner.id === profile?.id) continue
        if (entryRef.current[owner.id]?.unauthorized) continue
        targets.push(owner)
      }
    }
    const targetIds = new Set(targets.map((owner) => owner.id))
    for (const [id, existing] of warmSyncs.current) {
      const next = targets.find((owner) => owner.id === id)
      const nextKey = next ? syncConnectionKey(next.connection) : null
      if (!targetIds.has(id) || existing.connectionKey !== nextKey) {
        existing.stop()
        warmSyncs.current.delete(id)
      }
    }
    for (const owner of targets) {
      const connectionKey = syncConnectionKey(owner.connection)
      if (warmSyncs.current.has(owner.id)) continue
      let syncGeneration = transportGenerations.current.begin(owner.id, connectionKey, owner.id)
      let stopped = false
      let wakeFallback = () => {}
      let connecting = true
      const live = startRuntimeSync(owner.connection, {
        active: () => networkAvailable.current,
        onWake: () => wakeFallback(),
        onError: (message) => {
          if (stopped || !transportGenerations.current.acceptCallback(owner.id, syncGeneration))
            return
          if (current.current.activeId === owner.id)
            mobileReconnectTrace.markFailed(message, { generation: syncGeneration })
          updateEntry(owner, (previous) => ({
            ...previous,
            connected: false,
            error: message,
          }))
        },
        onStatus: (status) => {
          if (stopped || !transportGenerations.current.acceptCallback(owner.id, syncGeneration))
            return
          connecting = status === 'connecting'
          if (status === 'live' && current.current.activeId === owner.id) {
            mobileReconnectTrace.markConnected(syncGeneration)
          }
          wakeFallback()
        },
        onSnapshot: (snapshot) => {
          if (
            stopped ||
            !transportGenerations.current.acceptCallback(owner.id, syncGeneration, snapshot) ||
            !mutations.acceptsWorkspaceSnapshot(owner.connection, snapshot) ||
            (entryRef.current[owner.id]?.snapshot?.runtimeInstanceId ===
              snapshot.runtimeInstanceId &&
              (entryRef.current[owner.id]?.snapshot?.revision ?? -1) > snapshot.revision)
          )
            return
          if (current.current.activeId === owner.id) {
            mobileReconnectTrace.markFirstSnapshot(syncGeneration, 'websocket')
            markMobileResume('fresh-snapshot', 'websocket')
          }
          sequence.current.set(owner.id, (sequence.current.get(owner.id) ?? 0) + 1)
          mutations.workspaceRefreshed(
            owner.connection,
            mutations.workspaceRefreshCheckpoint(owner.connection),
            snapshot,
          )
          updateEntry(owner, (previous) => ({
            ...previous,
            snapshot,
            connected: true,
            lastSeen: new Date().toISOString(),
            error: null,
            unauthorized: false,
          }))
          if (current.current.activeId === owner.id) setReady(true)
        },
      })
      const needsFallback = () =>
        current.current.activeId === owner.id &&
        networkAvailable.current &&
        !live.online() &&
        // A revoked pairing cannot recover by polling; explicit Reconnect still checks it.
        !entryRef.current[owner.id]?.unauthorized &&
        // Cached UI is usable during the first handshake. Its existing deadlines/status
        // changes wake fallback on failure, without downloading two workspace baselines.
        (!connecting || (readyRef.current && !entryRef.current[owner.id]?.snapshot))
      const polling = startPolling(
        Effect.suspend(() => (needsFallback() ? refreshProfileEffect(owner) : Effect.void)),
        {
          enabled: needsFallback,
          interval: 5000,
          // An unreachable host is not hammered every second; foregrounding still retries at once.
          backoff: 60000,
          // refreshProfileEffect owns error publication and rejects failures superseded
          // by a newer request or streamed snapshot. Do not publish them again here.
          onError: () => {},
        },
      )
      wakeFallback = polling.wake
      warmSyncs.current.set(owner.id, {
        connectionKey,
        live,
        advanceGeneration: (generation) => {
          syncGeneration = generation
        },
        wakeFallback: polling.refresh,
        stop: () => {
          stopped = true
          live.stop()
          void polling.stop()
        },
      })
    }
    const activeSync = profile ? warmSyncs.current.get(profile.id) : undefined
    wakeSelectedLive.current = activeSync?.live.refresh
    wakeSelectedFallback.current = activeSync?.wakeFallback
  }, [
    registryLoaded,
    recovering,
    profile,
    registry.profiles,
    appForeground,
    effectiveComputerRefresh,
    refreshProfileEffect,
    updateEntry,
    mutations,
  ])
  useEffect(() => {
    // Once cache lookup finishes, an uncached computer needs its immediate HTTP fallback.
    if (ready) wakeSelectedFallback.current?.()
  }, [ready])
  useEffect(() => {
    if (!ready || !appForeground || effectiveComputerRefresh === 'manual') return
    let initial = true
    const polling = startPolling(
      Effect.suspend(() => {
        if (AppState.currentState !== 'active' || !networkAvailable.current) return Effect.void
        if (initial) {
          initial = false
          // Initial thread metadata is needed on cellular too. Pull requests and recurring
          // background refreshes retain the reduced setting's network policy below.
          return Effect.forEach(
            current.current.profiles.filter((owner) => owner.id !== current.current.activeId),
            refreshOverviewEffect,
            { concurrency: 3, discard: true },
          ).pipe(Effect.tap(() => Effect.sync(() => setStorageIssue('fleet', null))))
        }
        if (effectiveComputerRefresh !== 'reduced')
          return refreshAllEffect(false).pipe(
            Effect.tap(() => Effect.sync(() => setStorageIssue('fleet', null))),
          )
        // Reduced background activity on a metered link keeps other computers' summaries as
        // they are; the active computer still refreshes through its own connection.
        return Effect.tryPromise({
          try: () => Network.getNetworkStateAsync(),
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        }).pipe(
          Effect.flatMap((state) =>
            state.type === Network.NetworkStateType.CELLULAR
              ? Effect.void
              : refreshAllEffect(false),
          ),
          Effect.tap(() => Effect.sync(() => setStorageIssue('fleet', null))),
        )
      }),
      {
        interval: effectiveComputerRefresh === 'reduced' ? 120000 : 30000,
        // Fetch each computer at launch so its owned thread list is available promptly.
        immediate: true,
        onError: (error) => setStorageIssue('fleet', String(error)),
      },
    )
    // Returning from an iOS `inactive` prompt keeps the current schedule.
    wakeFleetOverview.current = polling.refresh
    const unsubscribe = subscribeAppResume(polling.refresh)
    return () => {
      if (wakeFleetOverview.current === polling.refresh) wakeFleetOverview.current = undefined
      void polling.stop()
      unsubscribe()
    }
  }, [
    ready,
    appForeground,
    registry.profiles,
    refreshAllEffect,
    refreshOverviewEffect,
    effectiveComputerRefresh,
    setStorageIssue,
  ])
  const refresh = useCallback(
    (...args: Parameters<typeof refreshEffect>) => runClientEffect(refreshEffect(...args)),
    [refreshEffect],
  )
  const connect = useCallback(
    (...args: Parameters<typeof connectEffect>) => runClientEffect(connectEffect(...args)),
    [connectEffect],
  )
  const selectRuntime = useCallback(
    (...args: Parameters<typeof selectRuntimeEffect>) =>
      runClientEffect(selectRuntimeEffect(...args)),
    [selectRuntimeEffect],
  )
  const forgetRuntime = useCallback(
    (...args: Parameters<typeof forgetRuntimeEffect>) =>
      runClientEffect(forgetRuntimeEffect(...args)),
    [forgetRuntimeEffect],
  )
  const renameRuntime = useCallback(
    (...args: Parameters<typeof renameRuntimeEffect>) =>
      runClientEffect(renameRuntimeEffect(...args)),
    [renameRuntimeEffect],
  )
  const disconnect = useCallback(
    (...args: Parameters<typeof disconnectEffect>) => runClientEffect(disconnectEffect(...args)),
    [disconnectEffect],
  )
  useEffect(() => {
    setPreviews((items) => {
      const next = items.filter((item) => {
        const owner = registry.profiles.find((profile) =>
          sameRuntimeConnection(profile.connection, item.connection),
        )
        return (
          !!owner &&
          (!entries[owner.id] || !optimisticTaskConfirmed(item, entries[owner.id], items))
        )
      })
      return next.length === items.length ? items : next
    })
  }, [previews, registry.profiles, entries])
  useEffect(() => {
    let flush = false
    for (const entry of Object.values(entries)) {
      if (!entry.snapshot) continue
      mutations.acknowledgeMessages(
        entry.profile.connection,
        entry.snapshot.workspace.tasks,
        entry.snapshot,
      )
      if (
        entry.connected &&
        mutations.hasReconcilableMessageReceipts(entry.profile.connection, entry.snapshot)
      ) {
        const key = `${entry.snapshot.runtimeInstanceId ?? ''}:${entry.snapshot.revision}:${mutationVersion}`
        if (reconciledReceiptKeys.current.get(entry.profile.id) !== key) {
          reconciledReceiptKeys.current.set(entry.profile.id, key)
          cacheDirty.current.add(entry.profile.id)
          flush = true
        }
      }
    }
    if (flush) persistNowRef.current?.()
  }, [entries, mutationVersion, mutations])
  const overviews = useMemo(
    () =>
      registry.profiles
        .map((item) =>
          previewTasks(
            {
              ...(sameRuntimeConnection(entries[item.id]?.profile.connection, item.connection)
                ? entries[item.id]
                : initialOverview(item)),
              profile: item,
              ...(!networkConnected || !connectionReady(item.connection)
                ? { connected: false }
                : {}),
            },
            previews.filter(
              (pending) =>
                !entries[item.id] || !optimisticTaskConfirmed(pending, entries[item.id], previews),
            ),
          ),
        )
        .map((entry) => {
          if (!entry.snapshot) return entry
          const tasks = mutations.pendingTasks(
            entry.profile.connection,
            entry.snapshot.workspace.tasks,
          )
          return tasks === entry.snapshot.workspace.tasks
            ? entry
            : {
                ...entry,
                snapshot: { ...entry.snapshot, workspace: { ...entry.snapshot.workspace, tasks } },
              }
        }),
    [
      registry.profiles,
      entries,
      previews,
      peerVersion,
      routeVersion,
      mutationVersion,
      mutations,
      networkConnected,
    ],
  )
  useStudioPairedComputers(overviews, registry, appForeground, readRuntimeEffect)
  const [presetSyncError, setPresetSyncError] = useApplicationState('')
  const {
    sharedScopedSettings,
    sharedOrganizations,
    sharedPinnedTabs,
    sharedBrowserProfiles,
    autoSyncBrowserProfiles,
    browserProfiles,
    sharedOverviewSections,
    threadOverviewSections,
    unifiedWorkspaceSections,
    browserOverviewSections,
    pullOverviewSections,
    globalAgentPresets,
    retiredGlobalAgentPresets,
    globalModelPreferences,
    globalModelPreferencesUpdatedAt,
  } = useMobilePreferences()
  const [settingsSyncError, setSettingsSyncError] = useApplicationState('')
  const presetRequests = useRef(new Set<string>())
  const failedPresetRequests = useRef(new Map<string, { fingerprint: string; error: string }>())
  useEffect(() => {
    const publishError = () =>
      setPresetSyncError(Array.from(failedPresetRequests.current.values()).at(-1)?.error ?? '')
    for (const id of failedPresetRequests.current.keys())
      if (!overviews.some((entry) => entry.profile.id === id))
        failedPresetRequests.current.delete(id)
    for (const entry of overviews) {
      if (!entry.connected || !entry.snapshot) {
        failedPresetRequests.current.delete(entry.profile.id)
        continue
      }
      const presets = pendingAgentPresets(globalAgentPresets, entry.snapshot.workspace.agents)
      const retired = retiredGlobalAgentPresets.filter((id) =>
        entry.snapshot?.workspace.agents.some((agent) => agent.id === id && agent.globalPreset),
      )
      const modelPreferences =
        globalModelPreferences !== null &&
        globalModelPreferencesUpdatedAt >
          (entry.snapshot.defaults?.globalModelPreferencesUpdatedAt ?? 0)
          ? globalModelPreferences
          : undefined
      const fingerprint = JSON.stringify([
        presets,
        retired,
        modelPreferences,
        globalModelPreferencesUpdatedAt,
      ])
      const issue = sharedSettingsIssue({ agents: presets })
      if (issue) {
        failedPresetRequests.current.set(entry.profile.id, { fingerprint, error: issue })
        continue
      }
      if (!presets.length && !retired.length && !modelPreferences) {
        failedPresetRequests.current.delete(entry.profile.id)
        continue
      }
      if (
        presetRequests.current.has(entry.profile.id) ||
        failedPresetRequests.current.get(entry.profile.id)?.fingerprint === fingerprint
      )
        continue
      presetRequests.current.add(entry.profile.id)
      void readRuntime(
        entry.profile,
        '/api/agents/presets/apply',
        {
          presets,
          retired,
          modelPreferences,
          modelPreferencesUpdatedAt: globalModelPreferencesUpdatedAt,
        },
        responses.ok,
      )
        .then(() => {
          failedPresetRequests.current.delete(entry.profile.id)
          publishError()
          return refreshProfile(entry.profile)
        })
        .catch((error: unknown) => {
          if (
            current.current.profiles.some((profile) =>
              sameRuntimeConnection(profile.connection, entry.profile.connection),
            ) &&
            entryRef.current[entry.profile.id]?.connected
          )
            failedPresetRequests.current.set(entry.profile.id, {
              fingerprint,
              error: error instanceof Error ? error.message : String(error),
            })
          publishError()
        })
        .finally(() => presetRequests.current.delete(entry.profile.id))
    }
    publishError()
  }, [
    globalAgentPresets,
    retiredGlobalAgentPresets,
    globalModelPreferences,
    globalModelPreferencesUpdatedAt,
    overviews,
    readRuntime,
    refreshProfile,
  ])
  const refreshSharedProfile = useRef(refreshProfile)
  refreshSharedProfile.current = refreshProfile
  const sharedStateTargets = useMemo(
    () =>
      overviews.map((entry) =>
        entry.connected && !connectionReady(entry.profile.connection)
          ? { ...entry, connected: false }
          : entry,
      ),
    [overviews, peerVersion, routeVersion],
  )
  const sharedStateInput = useRef({ targets: sharedStateTargets, ready, appForeground })
  sharedStateInput.current = { targets: sharedStateTargets, ready, appForeground }
  useEffect(() => {
    const request = (profile: RuntimeProfile, path: string, input: unknown, signal: AbortSignal) =>
      runClientEffect(
        createRuntimeClient(profile.connection).requestEffect(path, input, Schema.Unknown, {
          method: 'POST',
          timeoutMs: 15000,
        }),
        signal,
      )
    const synchronization = new SharedStateSynchronization({
      storage: mobileSharedStateStorage,
      createReplicaId: () => `app:${randomUUID()}`,
      readShared: () => readMobilePreferences().sharedScopedSettings,
      readOrganizations: () => readMobilePreferences().sharedOrganizations,
      publishOrganizations: (sharedOrganizations) =>
        updateMobilePreferences({ sharedOrganizations }),
      readPinnedTabs: () => readMobilePreferences().sharedPinnedTabs,
      publishPinnedTabs: (sharedPinnedTabs) => updateMobilePreferences({ sharedPinnedTabs }),
      readBrowserProfiles: () => readMobilePreferences().sharedBrowserProfiles,
      publishBrowserProfiles: (sharedBrowserProfiles) =>
        updateMobilePreferences({ sharedBrowserProfiles }),
      readOverviewSections: () => readMobilePreferences().sharedOverviewSections,
      publishOverviewSections: (sharedOverviewSections) =>
        updateMobilePreferences({ sharedOverviewSections }),
      publish: (shared) =>
        updateMobilePreferences({
          sharedScopedSettings: mergeSharedSettings(
            readMobilePreferences().sharedScopedSettings,
            shared,
          ),
        }),
      error: setSettingsSyncError,
      intervalMs:
        effectiveComputerRefresh === 'manual'
          ? null
          : effectiveComputerRefresh === 'reduced'
            ? 120000
            : 30000,
      request,
      refreshed: (profile) => refreshSharedProfile.current(profile),
    })
    sharedStateSync.current = synchronization
    const input = sharedStateInput.current
    synchronization.update(input.targets, input.ready && input.appForeground)
    return () => {
      if (sharedStateSync.current === synchronization) sharedStateSync.current = null
      void synchronization
        .stop()
        .catch((error) => console.error('Shared state cleanup failed', error))
    }
  }, [effectiveComputerRefresh, setSettingsSyncError])
  useEffect(() => {
    sharedStateSync.current?.update(sharedStateTargets, ready && appForeground)
  }, [
    sharedStateTargets,
    sharedScopedSettings,
    sharedOrganizations,
    sharedPinnedTabs,
    sharedBrowserProfiles,
    sharedOverviewSections,
    ready,
    appForeground,
  ])
  const observedBrowserProfiles = useRef<BrowserProfile[] | null>(null)
  const sharedBrowserProfilesSupported = overviews.some(
    (entry) => entry.snapshot?.sharedBrowserProfilesSupported === true,
  )
  useEffect(() => {
    if (!ready || !autoSyncBrowserProfiles || !sharedBrowserProfilesSupported) {
      observedBrowserProfiles.current = null
      return
    }
    const currentShared = sharedBrowserProfiles ?? emptySharedBrowserProfiles()
    const diff = diffBrowserProfilesToShared({
      before: observedBrowserProfiles.current,
      after: browserProfiles,
      shared: currentShared,
      now: Date.now(),
      createChangeId: randomUUID,
    })
    const projected = projectSharedBrowserProfiles(browserProfiles, diff.shared)
    observedBrowserProfiles.current = projected
    const profilesChanged = !sameSyncValue(projected, browserProfiles)
    if (diff.changed || profilesChanged) {
      updateMobilePreferences({
        ...(diff.changed ? { sharedBrowserProfiles: diff.shared } : {}),
        ...(profilesChanged ? { browserProfiles: projected } : {}),
      })
    }
  }, [
    ready,
    autoSyncBrowserProfiles,
    sharedBrowserProfilesSupported,
    browserProfiles,
    sharedBrowserProfiles,
  ])
  const observedOverviewSections = useRef<LocalOverviewSectionsState | null>(null)
  const sharedOverviewSectionsSupported = overviews.some(
    (entry) => entry.snapshot?.sharedOverviewSectionsSupported === true,
  )
  useEffect(() => {
    if (!ready || !sharedOverviewSectionsSupported) {
      observedOverviewSections.current = null
      return
    }
    const local: LocalOverviewSectionsState = {
      threads: threadOverviewSections,
      unified: unifiedWorkspaceSections,
      browser: browserOverviewSections,
      pulls: pullOverviewSections,
    }
    const currentShared = sharedOverviewSections ?? emptySharedOverviewSections()
    const diff = diffOverviewSectionsToShared({
      before: observedOverviewSections.current,
      after: local,
      shared: currentShared,
      now: Date.now(),
      createChangeId: randomUUID,
    })
    const projected = projectSharedOverviewSections(local, diff.shared)
    observedOverviewSections.current = projected
    const threadsChanged = !sameSyncValue(projected.threads, local.threads)
    const unifiedChanged = !sameSyncValue(projected.unified, local.unified)
    const browserChanged = !sameSyncValue(projected.browser, local.browser)
    const pullsChanged = !sameSyncValue(projected.pulls, local.pulls)
    if (diff.changed || threadsChanged || unifiedChanged || browserChanged || pullsChanged) {
      updateMobilePreferences({
        ...(diff.changed ? { sharedOverviewSections: diff.shared } : {}),
        ...(threadsChanged ? { threadOverviewSections: projected.threads } : {}),
        ...(unifiedChanged ? { unifiedWorkspaceSections: projected.unified } : {}),
        ...(browserChanged ? { browserOverviewSections: projected.browser } : {}),
        ...(pullsChanged ? { pullOverviewSections: projected.pulls } : {}),
      })
    }
  }, [
    ready,
    sharedOverviewSectionsSupported,
    threadOverviewSections,
    unifiedWorkspaceSections,
    browserOverviewSections,
    pullOverviewSections,
    sharedOverviewSections,
  ])
  const pendingMessages = useCallback(
    (task: Task) =>
      connection ? mutations.pendingMessages(connection, task, active?.snapshot ?? undefined) : [],
    [connection, mutations, active?.snapshot, mutationVersion],
  )
  const pendingMessagesFor = useCallback(
    (owner: RuntimeProfile, task: Task) => {
      const entry = entryRef.current[owner.id]
      const ownerSnapshot =
        entry && sameRuntimeConnection(entry.profile.connection, owner.connection)
          ? (entry.snapshot ?? undefined)
          : undefined
      return mutations.pendingMessages(owner.connection, task, ownerSnapshot)
    },
    [mutations, entries, mutationVersion],
  )
  const mutationStatus = useCallback(
    (owner: RuntimeProfile) => mutations.status(owner.connection),
    [mutations],
  )
  const retryMutations = useCallback(
    (owner: RuntimeProfile, confirmRenewalReplay = false, actionId?: string) =>
      runClientEffect(
        mutations.recoverEffect(owner.connection, true, confirmRenewalReplay, actionId),
      ),
    [mutations],
  )
  const discardMutations = useCallback(
    (owner: RuntimeProfile, actionId?: string) =>
      runClientEffect(mutations.discardEffect(owner.connection, actionId)),
    [mutations],
  )
  const attachmentUploads = useCallback(
    (owner: RuntimeProfile) => mutations.attachmentUploads(owner.connection),
    [mutations],
  )
  const attachmentPendingEffect = useCallback(
    (owner: RuntimeProfile, id: string) => mutations.attachmentPendingEffect(owner.connection, id),
    [mutations],
  )
  const reviewAttachments = useCallback(
    (owner: RuntimeProfile) => mutations.reviewAttachments(owner.connection),
    [mutations],
  )
  const requestAttachmentEffect = useCallback(
    (owner: RuntimeProfile, input: unknown, replacement: boolean) =>
      Effect.suspend(() => {
        if (!resolveRuntimeTarget(current.current.profiles, owner))
          return Effect.fail(new Error('This computer connection changed.'))
        return mutations
          .requestAttachmentEffect(owner.connection, input, replacement)
          .pipe(
            Effect.tapError(() => Effect.sync(() => mutations.reviewAttachments(owner.connection))),
          )
      }),
    [mutations],
  )
  const finishAttachmentEffect = useCallback(
    (owner: RuntimeProfile, id: string) => mutations.finishAttachmentEffect(owner.connection, id),
    [mutations],
  )
  const recoverAttachment = useCallback(
    (owner: RuntimeProfile, id: string) =>
      runClientEffect(
        mobileWorkflow(function* () {
          yield* mutations.retryAttachmentAfterReviewEffect(owner.connection, id)
          yield* readRuntimeEffect(
            owner,
            '/api/attachments/recover-to-draft',
            { id },
            attachmentUploadResultSchema,
          )
          yield* refreshProfileEffect(owner).pipe(Effect.catch(() => Effect.void))
          yield* mutations.finishAttachmentEffect(owner.connection, id)
        }),
      ),
    [mutations, readRuntimeEffect, refreshProfileEffect],
  )
  const discardAttachment = useCallback(
    (owner: RuntimeProfile, id: string) =>
      runClientEffect(mutations.discardAttachmentEffect(owner.connection, id)),
    [mutations],
  )
  const refreshAllOrRestore = useCallback(async () => {
    if (!registryWritable.current) {
      setRestoreAttempt((attempt) => attempt + 1)
      return
    }
    if (pendingCacheRestore.current.size || pendingMutationRestore.current.size)
      await runClientEffect(recoverOfflineStorageEffect()).catch(() => undefined)
    sharedStateSync.current?.retry()
    await refreshAll()
  }, [refreshAll, recoverOfflineStorageEffect])
  const readCache = useMemo(() => (profile ? cacheFor(profile) : null), [profile, cacheFor])
  const snapshot = overviews.find((entry) => entry.profile.id === profile?.id)?.snapshot ?? null
  const error =
    storageError ||
    settingsSyncError ||
    presetSyncError ||
    active?.error ||
    (registry.pendingPairings?.length
      ? 'A connection is waiting to finish pairing. Keep the computer online; recovery retries when you return to the app.'
      : '')
  const connected =
    networkConnected && (active?.connected ?? false) && (!connection || connectionReady(connection))
  // Mutation status is read through stable functions; its version still publishes a new value.
  const value = useMemo<Runtime>(
    () => ({
      previewTaskEffect,
      connection,
      profile,
      profiles: registry.profiles,
      activeId: registry.activeId,
      overviews,
      forgottenComputers,
      snapshot,
      connected,
      ready,
      registryLoaded,
      recovering,
      error,
      legacyDraftRuntimeId,
      connect,
      cancelPairing,
      selectRuntime,
      forgetRuntime,
      renameRuntime,
      disconnect,
      refresh,
      refreshAll: refreshAllOrRestore,
      refreshRuntime: refreshProfile,
      call,
      callEffect,
      read,
      readEffect,
      readRuntime,
      readRuntimeEffect,
      refreshRuntimeEffect: refreshProfileEffect,
      pendingMessages,
      pendingMessagesFor,
      mutationStatus,
      retryMutations,
      discardMutations,
      attachmentUploads,
      attachmentPendingEffect,
      requestAttachmentEffect,
      finishAttachmentEffect,
      reviewAttachments,
      recoverAttachment,
      discardAttachment,
      cacheForRuntime: cacheFor,
      readCache,
      refreshEffect,
      syncAccountSession,
      recoverAccountConnection,
      connectEffect,
      selectRuntimeEffect,
      forgetRuntimeEffect,
      renameRuntimeEffect,
      upgradeInternetEffect,
      setLocalNetworkEffect,
      setPeerRelayEffect,
      disconnectEffect,
    }),
    [
      mutationVersion,
      previewTaskEffect,
      connection,
      profile,
      registry.profiles,
      registry.activeId,
      overviews,
      forgottenComputers,
      snapshot,
      connected,
      ready,
      registryLoaded,
      recovering,
      error,
      legacyDraftRuntimeId,
      connect,
      cancelPairing,
      selectRuntime,
      forgetRuntime,
      renameRuntime,
      disconnect,
      refresh,
      refreshAllOrRestore,
      refreshProfile,
      call,
      callEffect,
      read,
      readEffect,
      readRuntime,
      readRuntimeEffect,
      refreshProfileEffect,
      pendingMessages,
      pendingMessagesFor,
      mutationStatus,
      retryMutations,
      discardMutations,
      attachmentUploads,
      attachmentPendingEffect,
      requestAttachmentEffect,
      finishAttachmentEffect,
      reviewAttachments,
      recoverAttachment,
      discardAttachment,
      cacheFor,
      readCache,
      refreshEffect,
      syncAccountSession,
      recoverAccountConnection,
      connectEffect,
      selectRuntimeEffect,
      forgetRuntimeEffect,
      renameRuntimeEffect,
      upgradeInternetEffect,
      setLocalNetworkEffect,
      setPeerRelayEffect,
      disconnectEffect,
    ],
  )
  return (
    <ToggleRuntimePin.Provider value={togglePin}>
      <RuntimeValueProvider value={value}>{children}</RuntimeValueProvider>
    </ToggleRuntimePin.Provider>
  )
}
/** Host-scoped controls never borrow the globally active computer's workspace or credentials. */
export function RuntimeScope({ runtimeId, children }: { runtimeId: string; children: ReactNode }) {
  const selectScope = useCallback(
    (runtime: Runtime) => ({
      runtime,
      entry: runtime.overviews.find((item) => item.profile.id === runtimeId),
      readRuntimeEffect: runtime.readRuntimeEffect,
      refreshRuntimeEffect: runtime.refreshRuntimeEffect,
    }),
    [runtimeId],
  )
  const { runtime, entry, readRuntimeEffect, refreshRuntimeEffect } = useRuntimeSelector(
    selectScope,
    (previous, next) =>
      previous.entry === next.entry &&
      previous.readRuntimeEffect === next.readRuntimeEffect &&
      previous.refreshRuntimeEffect === next.refreshRuntimeEffect,
  )
  const profile = entry?.profile
  const wokenRef = useRef<string | null>(null)
  useEffect(() => {
    if (!runtime.ready || !profile || entry?.connected) return
    const key = `${profile.id}:${profile.connection.address}`
    if (wokenRef.current === key) return
    wokenRef.current = key
    void runClientEffect(
      Effect.sync(() => retryRuntimeSync(profile.connection)).pipe(
        Effect.andThen(refreshRuntimeEffect(profile)),
      ),
    ).catch(() => undefined)
  }, [runtime.ready, profile, entry?.connected, refreshRuntimeEffect])
  const readEffect = useCallback<CallEffect>(
    (path, input, schema, method, options) =>
      profile
        ? readRuntimeEffect(profile, path, input, schema, method, options)
        : Effect.fail(
            new ConnectionChangedError({
              message: 'This computer is no longer saved',
            }),
          ),
    [profile, readRuntimeEffect],
  )
  const read = useCallback<Call>(
    (path, input, schema, method, options) =>
      runClientEffect(readEffect(path, input, schema, method, options), options?.signal),
    [readEffect],
  )
  const refreshEffect = useCallback(
    () =>
      profile
        ? Effect.sync(() => retryRuntimeSync(profile.connection)).pipe(
            Effect.andThen(refreshRuntimeEffect(profile)),
          )
        : Effect.void,
    [profile, refreshRuntimeEffect],
  )
  const refresh = useCallback(() => runClientEffect(refreshEffect()), [refreshEffect])
  const callEffect = useCallback<CallEffect>(
    (path, input, schema, method, options) =>
      readEffect(path, input, schema, method, options).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            const needsDefaultsRefresh =
              path === '/api/agents/settings/save' ||
              path === '/api/agents/settings/organization' ||
              path === '/api/agents/models/preference' ||
              path === '/api/agents/models/reset' ||
              path === '/api/agents/presets/apply'
            if (
              profile &&
              !options?.defer &&
              (needsDefaultsRefresh || !runtimeSyncOnline(profile.connection))
            )
              void runClientEffect(refreshRuntimeEffect(profile)).catch(() => undefined)
          }),
        ),
      ),
    [readEffect, profile, refreshRuntimeEffect],
  )
  const call = useCallback<Call>(
    (path, input, schema, method, options) =>
      runClientEffect(callEffect(path, input, schema, method, options), options?.signal),
    [callEffect],
  )
  const { pendingMessagesFor, cacheForRuntime } = runtime
  const entrySnapshot = entry?.snapshot
  const pendingMessages = useCallback(
    (task: Task) => (profile ? pendingMessagesFor(profile, task) : []),
    [profile, pendingMessagesFor, entrySnapshot],
  )
  const readCache = useMemo(
    () => (profile ? cacheForRuntime(profile) : null),
    [profile, cacheForRuntime],
  )
  const value = useMemo<Runtime | null>(
    () =>
      entry
        ? {
            ...runtime,
            activeId: runtimeId,
            profile: entry.profile,
            connection: entry.profile.connection,
            snapshot: entry.snapshot,
            connected: entry.connected,
            error: entry.error ?? '',
            read,
            readEffect,
            call,
            callEffect,
            refresh,
            refreshEffect,
            pendingMessages,
            readCache,
          }
        : null,
    [
      runtime,
      runtimeId,
      entry,
      read,
      readEffect,
      call,
      callEffect,
      refresh,
      refreshEffect,
      pendingMessages,
      readCache,
    ],
  )
  if (!entry || !value) return null
  return (
    <RuntimeValueProvider key={clientScopeKey(entry.profile.connection)} value={value}>
      {children}
    </RuntimeValueProvider>
  )
}
