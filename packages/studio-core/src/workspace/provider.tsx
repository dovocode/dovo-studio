import { browserSharedStateStorage } from '../runtime/shared-state-storage'
import { sameSyncValue } from '@dovo/client-runtime'
import {
  createRuntimeClient,
  runtimeComputerName,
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
  randomUUID,
  writeRuntimeSnapshotCache,
  RuntimeMutations,
  RuntimeRequestError,
  requestNeedsWorkspaceSync,
  requestReadWorkspaceDependency,
  requestWorkspaceTask,
  runtimeSnapshotPath,
  learnRuntimeRoutes,
  resetRuntimeNetworkRoutes,
  retryRuntimeSync,
  startRuntimeSync,
  runtimeSyncOnline,
  isUnauthorizedRuntimeError,
  retainWorkspace,
  pendingAgentPresets,
  sharedSettingsIssue,
  recoverRuntimePairings,
  mutableStruct,
  decode,
  decodeResult,
  saveRuntimePairing,
  cancelRuntimePairing,
  type PairingProof,
  connectionSchema,
  snapshotSchema,
  runtimeSnapshotCacheSchema,
  responses,
  runtimeProfile,
  upsertRuntime,
  removeRuntime,
  loadRuntimeOverviewEffect,
  loadFleetPullOverviewsEffect,
  pullOverviewScope,
  clearRuntimeRequestCache,
  getRuntimeSnapshotTag,
  hydrateOfflineOverview,
  retainRuntimeSnapshot,
  sameRuntimeConnection,
  resolveRuntimeTarget,
  verifyRuntimeReplacement,
  retainOverviewSnapshot,
  shouldPublishOverview,
  type RuntimeConnection,
  type RuntimeSnapshot,
  type RuntimeProfile,
  type RuntimeRegistry,
  type RuntimeOverview,
  type RuntimeReadCache,
  type WorkspacePatchResult,
} from '@dovo/protocol'
import { browserMutationStorage } from './read-cache'
import { recentSnapshot } from '../runtime/recent-snapshot'
import {
  currentRuntimeOverview,
  idleRuntimeOverview,
  replacedRuntimeConnection,
  visibleRuntimeOverviews,
} from '../runtime/ownership'
import { useAppPreferences, updateAppPreferences, readAppPreferences } from '../preferences'
import {
  type WorkspaceRequest,
  type WorkspaceRequestEffect,
  type WorkspaceContextValue,
} from './context'
import { WorkspaceValueProvider } from './selector'
import {
  previewWorkspace,
  withTaskPreview,
  taskPreviewConfirmed,
  type TaskPreview,
  type TaskPreviewChanges,
} from './task-previews'
import { useApplicationState } from '../runtime/application-state'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { Effect, Result, Schema, Semaphore } from 'effect'
import { startPolling, runClientEffect, clientTaskScope } from '@dovo/client-runtime'
import { createWorkspace } from './seed'
import { decodeWorkspace, encodeWorkspace, storageKey } from './persistence'
import {
  emptyRegistry,
  retainRuntimeRegistry,
  mergeRuntimeRegistry,
  readRuntimeRegistry,
  writeRuntimeRegistry,
  subscribeRuntimeRegistry,
} from './runtime-registry'
import type { Workspace } from './schema'

import { WorkspaceSynchronization, type WorkspaceOutbox } from '../runtime/synchronization'
import { workspacePatches } from '../runtime/patches'
import {
  browserReadCache,
  readWorkspaceDocument,
  writeWorkspaceDocument,
  readWorkspaceOutbox,
  writeWorkspaceOutbox,
} from './read-cache'
import {
  WORKSPACE_STORAGE_ERROR_PRIORITY,
  activeStorageIssue,
  updateStorageIssue,
  type StorageErrorMap,
  type WorkspaceStorageErrorSource,
} from './storage-errors'
const snapshotKey = 'dovo.runtime-snapshots.v1'
const connectionError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause))
export function WorkspaceProvider({
  children,
  runtimeId,
}: {
  children: ReactNode
  runtimeId?: string
}) {
  // A detached thread keeps its own computer selection without changing the main window.
  const selectRegistry = useCallback(
    (saved: RuntimeRegistry): RuntimeRegistry =>
      runtimeId
        ? {
            ...saved,
            activeId: saved.profiles.some((profile) => profile.id === runtimeId) ? runtimeId : null,
          }
        : saved,
    [runtimeId],
  )
  const {
    inputPreview,
    backgroundActivity,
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
  } = useAppPreferences()
  const [previews, setPreviews] = useApplicationState<TaskPreview[]>([])
  const previewTask = useCallback(
    <A extends WorkspacePatchResult>(
      connection: RuntimeConnection,
      taskId: string,
      changes: TaskPreviewChanges,
      action: () => Promise<A>,
    ) =>
      withTaskPreview(
        {
          id: Symbol(taskId),
          connection,
          taskId,
          changes,
          runtimeInstanceId:
            overviewsRef.current[
              registryRef.current.profiles.find(
                (profile) =>
                  profile.connection.address === connection.address &&
                  profile.connection.token === connection.token,
              )?.id ?? ''
            ]?.snapshot?.runtimeInstanceId,
        },
        setPreviews,
        action,
      ),
    [],
  )
  const [workspace, setState, current] = useApplicationState(createWorkspace)
  const [ready, setReady] = useApplicationState(false),
    [restoringConnection, setRestoringConnection] = useApplicationState(true),
    [storageErrors, setStorageErrors] = useApplicationState<
      StorageErrorMap<WorkspaceStorageErrorSource>
    >({}),
    writable = useRef(true)
  const setStorageIssue = useCallback(
    (source: WorkspaceStorageErrorSource, message: string | null) =>
      setStorageErrors((current) => updateStorageIssue(current, source, message)),
    [],
  )
  const storageError = useMemo(
    () => activeStorageIssue(storageErrors, WORKSPACE_STORAGE_ERROR_PRIORITY),
    [storageErrors],
  )
  const cacheFailures = useRef(new Map<string, string>())
  const pendingCacheRestore = useRef(new Set<string>())
  const syncCacheError = useCallback(() => {
    setStorageIssue('cache', cacheFailures.current.values().next().value ?? null)
  }, [setStorageIssue])
  const [connection, setConnection, connectionRef] = useApplicationState<RuntimeConnection | null>(
    null,
  )
  const [settingsSyncError, setSettingsSyncError] = useApplicationState('')
  const sharedStateSync = useRef<SharedStateSynchronization | null>(null)
  const presetRequests = useRef(new Set<string>())
  const failedPresetRequests = useRef(new Map<string, { fingerprint: string; error: string }>())
  const [presetSyncError, setPresetSyncError] = useApplicationState<string | null>(null)
  const localOwnerToken = useRef<string | null>(null)
  const [snapshot, setSnapshotState, snapshotRef] = useApplicationState<RuntimeSnapshot | null>(
      null,
    ),
    [connected, setConnected] = useApplicationState(false),
    [syncError, setSyncError] = useApplicationState<string | null>(null)
  const snapshotConnection = useRef<RuntimeConnection | null>(null)
  const setSnapshot = useCallback(
    (value: RuntimeSnapshot | null, target: RuntimeConnection | null) => {
      if (value && !synchronization.acceptsRevision(value.revision, value.runtimeInstanceId)) return
      const retained = retainRuntimeSnapshot(
        snapshotRef.current,
        snapshotConnection.current,
        value,
        target,
      )
      snapshotConnection.current = target
      setSnapshotState(retained)
    },
    [],
  )
  const [runtimeRegistry, setRegistry, registryRef] = useApplicationState(
    emptyRegistry,
    retainRuntimeRegistry,
  )
  const [overviews, setOverviews, overviewsRef] = useApplicationState<
    Record<string, RuntimeOverview>
  >({}, (previous, next) => {
    if (
      !previous ||
      Object.keys(previous).length !== Object.keys(next).length ||
      Object.entries(next).some(([id, entry]) => shouldPublishOverview(previous[id], entry))
    )
      return next
    return previous
  })
  const cacheDirty = useRef(new Set<string>())
  const cacheWrites = useRef(
    new Map<
      string,
      {
        address: string
        token: string
        snapshot: RuntimeSnapshot
        tag: string | undefined
        pullsRef: unknown
        pulls: string
        writtenAt: number
      }
    >(),
  )
  const installedSnapshot = useRef<{
    address: string
    token: string
    tag: string
    version: number
  } | null>(null)
  const caches = useRef(
    new Map<
      string,
      {
        address: string
        token: string
        cache: RuntimeReadCache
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
      cacheWrites.current.delete(profile.id)
      if (entry)
        clearRuntimeRequestCache({
          address: entry.address,
          token: entry.token,
        })
      if (entry) void entry.cache.close()
      entry = {
        address: profile.connection.address,
        token: profile.connection.token,
        cache: browserReadCache(profile.connection),
      }
      caches.current.set(profile.id, entry)
    }
    return entry.cache
  }, [])
  const assertProfile = useCallback((profile: RuntimeProfile) => {
    if (!resolveRuntimeTarget(registryRef.current.profiles, profile))
      throw new Error('This device connection changed. Reopen the item to continue.')
  }, [])
  const busyHosts = useRef(new Set<string>())
  const snapshotDurations = useRef(new Map<string, number>())
  const busySnapshots = useRef(new Set<string>())
  const snapshotOrder = useRef(new Map<string, number>())
  const bootstrapped = useRef(false),
    connecting = useRef(0)
  const changingConnection = useRef(false)
  const [mutationVersion, setMutationVersion] = useApplicationState(0)
  const [mutations] = useApplicationState(
    () =>
      new RuntimeMutations(browserMutationStorage, () =>
        setMutationVersion((version) => version + 1),
      ),
  )
  const [storageLock] = useApplicationState(() => Effect.runSync(Semaphore.make(1)))
  const [syncVersion, setSyncVersion] = useApplicationState(0)
  const [synchronization] = useState(
    () =>
      new WorkspaceSynchronization(
        setSyncError,
        (target, patch, id) => mutations.workspaceEffect(target, patch, id),
        writeWorkspaceOutbox,
        () => setSyncVersion((version) => version + 1),
      ),
  )
  const beforeReplace = useCallback(
    (previous: RuntimeConnection) =>
      mutations.assertEmptyEffect(previous).pipe(
        Effect.asVoid,
        Effect.mapError(
          (error) =>
            new Error(
              `Resolve saved actions before updating this computer connection. ${error.message}`,
            ),
        ),
      ),
    [mutations],
  )
  const beforeRecoveredReplacement = useCallback(
    (previous: RuntimeConnection) =>
      beforeReplace(previous).pipe(
        Effect.flatMap(() =>
          Effect.tryPromise({ try: () => readWorkspaceOutbox(previous), catch: connectionError }),
        ),
        Effect.flatMap((outbox) =>
          outbox
            ? Effect.fail(
                new Error(
                  'Saved workspace edits must be resolved before finishing this pairing. Open the saved computer and retry sync, or update its address to transfer the edits.',
                ),
              )
            : Effect.void,
        ),
      ),
    [beforeReplace],
  )
  const mutationStatus = useCallback(
    (profile: RuntimeProfile) => mutations.status(profile.connection),
    [mutations],
  )
  const discardMutations = useCallback(
    (profile: RuntimeProfile, actionId?: string) =>
      runClientEffect(
        Effect.try({ try: () => assertProfile(profile), catch: connectionError }).pipe(
          Effect.flatMap(() => mutations.discardEffect(profile.connection, actionId)),
        ),
      ),
    [assertProfile, mutations],
  )
  const retryMutations = useCallback(
    (profile: RuntimeProfile, confirmRenewalReplay = false, actionId?: string) =>
      runClientEffect(
        Effect.try({ try: () => assertProfile(profile), catch: connectionError }).pipe(
          Effect.flatMap(() =>
            mutations.recoverEffect(profile.connection, true, confirmRenewalReplay, actionId),
          ),
        ),
      ),
    [assertProfile, mutations],
  )
  const install = useCallback((value: Workspace) => {
    installedSnapshot.current = null
    const next = {
      ...value,
      tasks: value.tasks.filter((task) => !task.example && !task.replica),
    }
    setState(retainWorkspace(current.current, next))
  }, [])
  const installSnapshot = useCallback(
    (target: RuntimeConnection, received: RuntimeSnapshot) => {
      if (!synchronization.acceptsRevision(received.revision, received.runtimeInstanceId)) return
      const value = retainRuntimeSnapshot(
        snapshotRef.current,
        snapshotConnection.current,
        received,
        target,
      )
      if (!value) return
      const tag = getRuntimeSnapshotTag(value)
      const previous = installedSnapshot.current
      if (
        tag &&
        previous &&
        previous.tag === tag &&
        previous.address === target.address &&
        previous.token === target.token &&
        previous.version === synchronization.projectionVersion()
      )
        return
      install(synchronization.project(value.workspace))
      synchronization.refreshed(value.runtimeInstanceId)
      mutations.workspaceRefreshed(target, mutations.workspaceRefreshCheckpoint(target), value)
      if (tag)
        installedSnapshot.current = {
          address: target.address,
          token: target.token,
          tag,
          version: synchronization.projectionVersion(),
        }
    },
    [install, synchronization, mutations],
  )
  const clearConnection = useCallback(() => {
    if (connectionRef.current) clearRuntimeRequestCache(connectionRef.current)
    connecting.current++
    setConnection(null)
    setConnected(false)
    setSnapshot(null, null)
    synchronization.bind(null)
    setSyncError(null)
    install({ ...createWorkspace(), repositories: [], agents: [], tasks: [], automations: [] })
  }, [install, synchronization])
  // False once the saved registry could not be read: writing would replace every saved
  // computer with the empty fallback the session started from.
  const registryWritable = useRef(true)
  const persistRegistryEffect = useCallback(
    (value: RuntimeRegistry) =>
      Effect.tryPromise({
        try: () => {
          if (!registryWritable.current)
            throw new Error(
              'Saved computers could not be loaded at startup. Restart the app before changing connections.',
            )
          if (sameSyncValue(value, registryRef.current)) return Promise.resolve(value)
          if (!runtimeId) return writeRuntimeRegistry(value)
          return readRuntimeRegistry().then((saved) =>
            writeRuntimeRegistry({
              ...mergeRuntimeRegistry(saved, registryRef.current, value),
              activeId: saved.activeId,
            }).then(selectRegistry),
          )
        },
        catch: connectionError,
      }).pipe(
        Effect.tap((saved) =>
          Effect.sync(() => {
            const activeId = value.activeId
            setRegistry({
              ...saved,
              activeId: saved.profiles.some((profile) => profile.id === activeId) ? activeId : null,
            })
            setStorageIssue('registry', null)
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() =>
            setStorageIssue('registry', `Could not save runtime connections. ${error.message}`),
          ),
        ),
        Effect.asVoid,
      ),
    [runtimeId, selectRegistry, setStorageIssue],
  )
  const saveRegistry = useCallback(
    (change: (current: RuntimeRegistry) => RuntimeRegistry) => {
      return runClientEffect(
        storageLock
          .withPermits(1)(Effect.suspend(() => persistRegistryEffect(change(registryRef.current))))
          .pipe(Effect.uninterruptible),
      )
    },
    [storageLock, persistRegistryEffect],
  )
  useEffect(
    () =>
      subscribeRuntimeRegistry(() => {
        void runClientEffect(
          storageLock.withPermits(1)(
            Effect.tryPromise({
              try: readRuntimeRegistry,
              catch: connectionError,
            }).pipe(
              Effect.tap((saved) =>
                Effect.sync(() => {
                  const prior = registryRef.current
                  const active = prior.profiles.find((profile) => profile.id === prior.activeId)
                  const retained = active && resolveRuntimeTarget(saved.profiles, active)
                  // The list is shared with other windows. The current selection is local to this one.
                  setRegistry({ ...saved, activeId: retained?.id ?? null })
                  setStorageIssue('registry', null)
                  if (runtimeId && saved.profiles.some((profile) => profile.id === runtimeId))
                    setStorageIssue('detachedMissing', null)
                  if (active && !retained && connectionRef.current) clearConnection()
                }),
              ),
            ),
          ),
        ).catch((error: unknown) =>
          setStorageIssue('registry', `Could not reload saved computers. ${String(error)}`),
        )
      }),
    [storageLock, clearConnection, runtimeId, setStorageIssue],
  )
  const cancelPairing = useCallback(
    (address: string, proof: PairingProof) =>
      runClientEffect(
        storageLock
          .withPermits(1)(
            Effect.suspend(() =>
              cancelRuntimePairing(
                registryRef.current,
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
  const updateOverview = useCallback((value: RuntimeOverview) => {
    if (
      value.connected &&
      value.snapshot &&
      !synchronization.acceptsRevision(value.snapshot.revision, value.snapshot.runtimeInstanceId)
    )
      return
    if (!resolveRuntimeTarget(registryRef.current.profiles, value.profile)) return
    const next = {
      ...overviewsRef.current,
      [value.profile.id]: retainOverviewSnapshot(overviewsRef.current[value.profile.id], value),
    }
    setOverviews(next)
    if (value.connected && value.snapshot) cacheDirty.current.add(value.profile.id)
  }, [])
  useEffect(() => {
    const learned = new Map<string, RuntimeConnection>()
    let routeError: string | null = null
    for (const entry of Object.values(overviews)) {
      const saved = resolveRuntimeTarget(runtimeRegistry.profiles, entry.profile)
      if (!saved || !entry.connected || !entry.snapshot) continue
      try {
        const next = learnRuntimeRoutes(saved.connection, entry.snapshot)
        if (!sameSyncValue(next, saved.connection)) learned.set(saved.id, next)
      } catch (error) {
        routeError ??= error instanceof Error ? error.message : String(error)
      }
    }
    setStorageIssue('routes', routeError)
    if (learned.size)
      void saveRegistry((registry) => ({
        ...registry,
        profiles: registry.profiles.map((profile) => {
          const next = learned.get(profile.id)
          return next && sameRuntimeConnection(profile.connection, next)
            ? { ...profile, connection: next }
            : profile
        }),
      })).catch(() => undefined)
  }, [overviews, runtimeRegistry.profiles, saveRegistry, setStorageIssue])
  const persistNowRef = useRef<(() => void) | null>(null)
  const reconciledReceiptKeys = useRef(new Map<string, string>())
  useEffect(() => {
    const persist = Effect.gen(function* () {
      if (!cacheDirty.current.size) return
      const ids = [...cacheDirty.current]
      yield* Effect.forEach(
        ids,
        (id) =>
          Effect.gen(function* () {
            const entry = overviewsRef.current[id]
            if (
              !entry?.snapshot ||
              !resolveRuntimeTarget(registryRef.current.profiles, entry.profile)
            ) {
              cacheDirty.current.delete(id)
              return
            }
            const entrySnapshot = entry.snapshot
            const tag = getRuntimeSnapshotTag(entrySnapshot)
            const previous = cacheWrites.current.get(id)
            const pulls =
              previous && previous.pullsRef === entry.pulls
                ? previous.pulls
                : JSON.stringify(entry.pulls)
            const now = Date.now()
            if (
              tag &&
              previous &&
              previous.tag === tag &&
              previous.snapshot === entrySnapshot &&
              previous.address === entry.profile.connection.address &&
              previous.token === entry.profile.connection.token &&
              previous.pulls === pulls &&
              now - previous.writtenAt < 60000 &&
              !mutations.hasReconcilableMessageReceipts(entry.profile.connection, entrySnapshot)
            ) {
              const latest = overviewsRef.current[id]
              if (latest?.snapshot === entrySnapshot && latest.pulls === entry.pulls)
                cacheDirty.current.delete(id)
              return
            }
            const result = yield* Effect.result(
              Effect.gen(function* () {
                const cached = yield* writeRuntimeSnapshotCache(cacheFor(entry.profile), {
                  snapshot: entrySnapshot,
                  lastSeen: entry.lastSeen,
                  pulls: entry.pulls,
                })
                if (cached) {
                  yield* mutations.taskCreationsCachedEffect(
                    entry.profile.connection,
                    cached.workspace.tasks,
                    cached,
                  )
                  yield* mutations.messagesCachedEffect(
                    entry.profile.connection,
                    cached,
                    entrySnapshot,
                  )
                }
              }),
            )
            if (Result.isFailure(result)) {
              cacheDirty.current.add(id)
              cacheFailures.current.set(
                id,
                'Could not cache device workspaces. Keep this window open.',
              )
              syncCacheError()
              return
            }
            cacheFailures.current.delete(id)
            pendingCacheRestore.current.delete(id)
            syncCacheError()
            if (resolveRuntimeTarget(registryRef.current.profiles, entry.profile))
              cacheWrites.current.set(id, {
                address: entry.profile.connection.address,
                token: entry.profile.connection.token,
                snapshot: entrySnapshot,
                tag,
                pullsRef: entry.pulls,
                pulls,
                writtenAt: now,
              })
            const latest = overviewsRef.current[id]
            if (latest?.snapshot === entrySnapshot && latest.pulls === entry.pulls)
              cacheDirty.current.delete(id)
          }),
        { concurrency: 3, discard: true },
      )
    }).pipe(Effect.uninterruptible)
    const polling = startPolling(
      persist.pipe(
        Effect.andThen(
          Effect.suspend(() =>
            document.visibilityState === 'visible' && synchronization.needsStorageRetry()
              ? synchronization.retryEffect()
              : Effect.void,
          ),
        ),
      ),
      {
        interval: 5000,
        immediate: false,
        onError: (error) => setSyncError(error.message),
      },
    )
    persistNowRef.current = polling.refresh
    window.addEventListener('pagehide', polling.refresh)
    return () => {
      if (persistNowRef.current === polling.refresh) persistNowRef.current = null
      window.removeEventListener('pagehide', polling.refresh)
      void polling.stop().then(() => runClientEffect(persist))
    }
  }, [cacheFor, synchronization, mutations, syncCacheError])
  const recoverOfflineCachesEffect = useCallback(
    () =>
      Effect.suspend(() => {
        const ids = [...pendingCacheRestore.current]
        if (!ids.length) return Effect.void
        return Effect.forEach(
          ids,
          (id) =>
            Effect.gen(function* () {
              const profile = registryRef.current.profiles.find((item) => item.id === id)
              if (!profile) {
                pendingCacheRestore.current.delete(id)
                cacheFailures.current.delete(id)
                syncCacheError()
                return
              }
              const currentOverview = currentRuntimeOverview(profile, overviewsRef.current[id])
              if (currentOverview?.connected || currentOverview?.snapshot) {
                pendingCacheRestore.current.delete(id)
                cacheFailures.current.delete(id)
                syncCacheError()
                return
              }
              const result = yield* Effect.result(
                cacheFor(profile).readEffect('snapshot', runtimeSnapshotCacheSchema),
              )
              if (Result.isFailure(result)) {
                cacheFailures.current.set(
                  id,
                  'Saved device cache could not be loaded. Reconnect to refresh it.',
                )
                syncCacheError()
                return
              }
              pendingCacheRestore.current.delete(id)
              cacheFailures.current.delete(id)
              syncCacheError()
              const stored = result.success
              if (!stored) return
              const latestProfile = resolveRuntimeTarget(registryRef.current.profiles, profile)
              if (!latestProfile) return
              const previous = currentRuntimeOverview(latestProfile, overviewsRef.current[id])
              const entry = previous ?? idleRuntimeOverview(latestProfile)
              const restored = hydrateOfflineOverview(entry, {
                snapshot: stored.value.snapshot,
                lastSeen: stored.value.lastSeen,
                pulls: stored.value.pulls ? { ...stored.value.pulls, partial: true } : null,
              })
              if (restored !== previous) updateOverview(restored)
              if (
                restored.snapshot &&
                registryRef.current.activeId === id &&
                !snapshotRef.current &&
                sameRuntimeConnection(connectionRef.current, latestProfile.connection)
              ) {
                setSnapshot(restored.snapshot, latestProfile.connection)
                if (!synchronization.hasPending())
                  installSnapshot(latestProfile.connection, restored.snapshot)
              }
            }),
          { concurrency: 3, discard: true },
        )
      }),
    [cacheFor, installSnapshot, setSnapshot, synchronization, syncCacheError, updateOverview],
  )
  const flush = useCallback(
    (taskId?: string) =>
      taskId ? runClientEffect(synchronization.flushTaskEffect(taskId)) : synchronization.flush(),
    [synchronization],
  )
  const setWorkspace = useCallback<Dispatch<SetStateAction<Workspace>>>(
    (update) => {
      if (synchronization.isResolving())
        throw new Error('Wait for the conflict resolution to finish before editing.')
      if (changingConnection.current)
        throw new Error('Connection is changing. Wait before editing.')
      if (connection !== connectionRef.current)
        throw new Error('Runtime connection changed. Reopen this view before editing.')
      const before = current.current,
        next = typeof update === 'function' ? update(before) : update
      install(next)
      if (connectionRef.current) {
        synchronization.enqueue(workspacePatches(before, next), next)
        void flush().catch(() => {
          /* The error stays visible and unsent edits remain queued. */
        })
      }
    },
    [connection, flush, install, synchronization],
  )
  const adopt = useCallback(
    (
      profile: RuntimeProfile,
      value: RuntimeSnapshot | null,
      online: boolean,
      outbox: WorkspaceOutbox | null = null,
      persist = true,
    ) => {
      synchronization.bind(profile.connection, outbox)
      installedSnapshot.current = null
      setConnection(profile.connection)
      setSnapshot(value, profile.connection)
      if (outbox) install(outbox.workspace)
      else if (value) installSnapshot(profile.connection, value)
      else
        install({
          ...createWorkspace(),
          repositories: [],
          agents: [],
          tasks: [],
          automations: [],
        })
      setConnected(online)
      setSyncError(
        outbox
          ? 'Saved edits will sync when this computer is reachable.'
          : online
            ? null
            : 'This runtime is offline. Showing its last saved workspace.',
      )
      if (online) synchronization.clearNetworkError(value?.workspaceReconciliationSupported)
      if (persist)
        void saveRegistry((saved) => upsertRuntime(saved, profile)).catch(() => {
          /* Storage error remains visible. */
        })
    },
    [install, installSnapshot, saveRegistry, synchronization],
  )
  const openProfileEffect = useCallback(
    (profile: RuntimeProfile, proof?: PairingProof, selectSaved = false) =>
      Effect.acquireUseRelease(
        Effect.try({
          try: () => {
            if (changingConnection.current)
              throw new Error('Another connection change is in progress.')
            changingConnection.current = true
          },
          catch: connectionError,
        }),
        () =>
          Effect.gen(function* () {
            if (runtimeId && profile.id !== runtimeId)
              return yield* Effect.fail(
                new Error(
                  'Open this computer in the main window. This window stays with its thread’s computer.',
                ),
              )
            const attempt = ++connecting.current
            const previousProfile = registryRef.current.profiles.find(
              (item) => item.id === profile.id,
            )
            const previousConnection =
              registryRef.current.activeId === profile.id
                ? connectionRef.current
                : previousProfile?.connection
            const replacing =
              !!previousConnection &&
              (previousConnection.address !== profile.connection.address ||
                previousConnection.token !== profile.connection.token)
            const replacingActive = replacing && registryRef.current.activeId === profile.id
            if (replacing && previousConnection) yield* beforeReplace(previousConnection)
            if (!replacingActive && !selectSaved) yield* synchronization.flushEffect()
            const saved = yield* synchronization.savedEffect()
            const checkpoint = saved.checkpoint
            const accepts = () =>
              replacingActive || selectSaved
                ? synchronization.acceptsSaved(checkpoint)
                : synchronization.accepts(checkpoint)
            let outbox: WorkspaceOutbox | null = yield* Effect.tryPromise({
              try: () => readWorkspaceOutbox(profile.connection),
              catch: connectionError,
            })
            if (replacing && previousConnection) {
              const oldOutbox = replacingActive
                ? saved.outbox
                : yield* Effect.tryPromise({
                    try: () => readWorkspaceOutbox(previousConnection),
                    catch: connectionError,
                  })
              if (oldOutbox && outbox && !sameSyncValue(oldOutbox, outbox))
                return yield* Effect.fail(
                  new Error(
                    'Both addresses have saved edits. Resolve the target connection edits before replacing it.',
                  ),
                )
              outbox = oldOutbox ?? outbox
            }
            // When switching to an already-connected saved computer, adopt its live overview
            // snapshot immediately instead of blocking navigation on a full HTTP /api/snapshot;
            // startRuntimeSync delivers live deltas right after adopt().
            const switchMaxAgeMs = 15 * 60_000
            const cached =
              !proof && !replacing
                ? recentSnapshot(
                    profile,
                    overviewsRef.current[profile.id],
                    Date.now(),
                    selectSaved ? switchMaxAgeMs : 15_000,
                  )
                : null
            let offlineError: string | null = null
            const value =
              cached ??
              (yield* createRuntimeClient(profile.connection)
                .requestEffect(runtimeSnapshotPath(profile.connection), undefined, snapshotSchema, {
                  method: 'GET',
                })
                .pipe(
                  Effect.catch((error) =>
                    Effect.gen(function* () {
                      if (
                        !selectSaved ||
                        replacing ||
                        !(error instanceof RuntimeRequestError) ||
                        !(
                          error.kind === 'connection' ||
                          error.kind === 'timeout' ||
                          error.status === 502 ||
                          error.status === 503 ||
                          error.status === 504
                        )
                      )
                        return yield* Effect.fail(error)
                      const retained = currentRuntimeOverview(
                        profile,
                        overviewsRef.current[profile.id],
                      )?.snapshot
                      const stored = retained
                        ? undefined
                        : yield* Effect.tryPromise({
                            try: () =>
                              cacheFor(profile).read('snapshot', runtimeSnapshotCacheSchema),
                            catch: connectionError,
                          }).pipe(
                            Effect.catch((cacheError) =>
                              Effect.sync(() => {
                                pendingCacheRestore.current.add(profile.id)
                                cacheFailures.current.set(
                                  profile.id,
                                  `Saved device cache could not be loaded. ${cacheError.message}`,
                                )
                                syncCacheError()
                                return null
                              }),
                            ),
                          )
                      const fallback = retained ?? stored?.value.snapshot ?? null
                      if (!fallback && !outbox) return yield* Effect.fail(error)
                      offlineError = error.message
                      return fallback
                    }),
                  ),
                ))
            if (attempt !== connecting.current)
              return yield* Effect.fail(new Error('Another runtime connection was selected'))
            if (!accepts())
              return yield* Effect.fail(
                new Error(
                  'The workspace changed while connecting. Wait for changes to sync, then try again.',
                ),
              )
            // Saved edits, caches and windows follow the profile ID: keep it on the same computer.
            const verified =
              replacing && value
                ? yield* Effect.try({
                    try: () =>
                      verifyRuntimeReplacement(
                        replacedRuntimeConnection(
                          previousConnection,
                          previousProfile?.connection,
                          overviewsRef.current[profile.id],
                        ),
                        profile.connection,
                        value,
                      ),
                    catch: connectionError,
                  })
                : profile.connection
            if (!(selectSaved && connectionRef.current))
              yield* Effect.tryPromise({
                try: () =>
                  writeWorkspaceDocument(
                    `${storageKey}.before-connection`,
                    encodeWorkspace(current.current),
                  ),
                catch: connectionError,
              }).pipe(Effect.uninterruptible)
            if (attempt !== connecting.current || !accepts())
              return yield* Effect.fail(
                new Error('The workspace changed while connecting. Try again after it syncs.'),
              )
            if (replacing && outbox)
              yield* Effect.tryPromise({
                try: () => writeWorkspaceOutbox(profile.connection, outbox),
                catch: connectionError,
              }).pipe(Effect.uninterruptible)
            const named = {
              ...profile,
              connection: verified,
              name: offlineError ? profile.name : runtimeComputerName({ profile, snapshot: value }),
              nameIsCustom: runtimeHasCustomName(profile),
            }
            const previous = overviewsRef.current[profile.id]
            yield* storageLock
              .withPermits(1)(
                Effect.suspend(() =>
                  proof
                    ? saveRuntimePairing(
                        registryRef.current,
                        { profile: named, proof },
                        persistRegistryEffect,
                        beforeReplace,
                        () => Effect.sync(() => registryRef.current),
                      ).pipe(Effect.asVoid)
                    : (replacing && previousConnection
                        ? beforeReplace(previousConnection)
                        : Effect.void
                      ).pipe(
                        Effect.flatMap(() => {
                          if (!selectSaved)
                            return persistRegistryEffect(upsertRuntime(registryRef.current, named))
                          const target = resolveRuntimeTarget(registryRef.current.profiles, profile)
                          if (!target)
                            return Effect.fail(
                              new Error('The saved computer changed. Select it again.'),
                            )
                          return persistRegistryEffect({
                            ...registryRef.current,
                            activeId: target.id,
                          })
                        }),
                      ),
                ),
              )
              .pipe(Effect.uninterruptible)
            const selected = selectSaved
              ? resolveRuntimeTarget(registryRef.current.profiles, profile)
              : named
            if (!selected || (selectSaved && registryRef.current.activeId !== selected.id))
              return yield* Effect.fail(new Error('The saved computer changed. Select it again.'))
            adopt(selected, value, offlineError === null, outbox, false)
            if (replacing && previousConnection && outbox) {
              const transferredIds = outbox.ids ?? []
              yield* Effect.tryPromise({
                try: () =>
                  writeWorkspaceOutbox(previousConnection, null, {
                    remove: transferredIds,
                    append: [],
                  }),
                catch: connectionError,
              }).pipe(
                Effect.tap(() => Effect.sync(() => setStorageIssue('outboxBackup', null))),
                Effect.catch((error) =>
                  Effect.sync(() =>
                    setStorageIssue(
                      'outboxBackup',
                      `Connected with your saved edits, but the old address backup could not be removed. ${error.message}`,
                    ),
                  ),
                ),
              )
            }
            updateOverview({
              ...(previous?.profile.connection.token === profile.connection.token
                ? previous
                : idleRuntimeOverview(named)),
              profile: selected,
              snapshot: value,
              connected: offlineError === null,
              lastSeen: offlineError ? (previous?.lastSeen ?? null) : new Date().toISOString(),
              error: offlineError,
            })
          }),
        () =>
          Effect.sync(() => {
            changingConnection.current = false
          }),
      ),
    [
      adopt,
      synchronization,
      updateOverview,
      storageLock,
      persistRegistryEffect,
      beforeReplace,
      cacheFor,
      runtimeId,
      setStorageIssue,
      syncCacheError,
    ],
  )
  const openProfile = useCallback(
    (profile: RuntimeProfile, proof?: PairingProof, selectSaved = false) =>
      runClientEffect(openProfileEffect(profile, proof, selectSaved)),
    [openProfileEffect],
  )
  useEffect(() => {
    if (!ready) return
    const commands = clientTaskScope()
    const recover = storageLock
      .withPermits(1)(
        Effect.suspend(() => {
          const before = registryRef.current
          return recoverRuntimePairings(
            before,
            persistRegistryEffect,
            beforeRecoveredReplacement,
            () => Effect.sync(() => registryRef.current),
          ).pipe(
            Effect.map((saved) => {
              const selected = selectRegistry(saved)
              const active = selected.profiles.find((item) => item.id === selected.activeId)
              const old = before.profiles.find((item) => item.id === selected.activeId)
              return active &&
                (active.connection.address !== old?.connection.address ||
                  active.connection.token !== old?.connection.token)
                ? active
                : null
            }),
          )
        }),
      )
      .pipe(
        Effect.flatMap((active) => (active ? openProfileEffect(active) : Effect.void)),
        Effect.tap(() => Effect.sync(() => setStorageIssue('pairingRecovery', null))),
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.sync(() => setStorageIssue('pairingRecovery', error.message)),
        ),
      )
    const foreground = () => {
      if (document.visibilityState === 'visible') {
        void commands.run(recover)
        if (pendingCacheRestore.current.size) void commands.run(recoverOfflineCachesEffect())
      }
    }
    foreground()
    document.addEventListener('visibilitychange', foreground)
    window.addEventListener('focus', foreground)
    return () => {
      document.removeEventListener('visibilitychange', foreground)
      window.removeEventListener('focus', foreground)
      void commands.stop()
    }
  }, [
    ready,
    storageLock,
    persistRegistryEffect,
    openProfileEffect,
    beforeRecoveredReplacement,
    selectRegistry,
    setStorageIssue,
    recoverOfflineCachesEffect,
  ])
  const connect = useCallback(
    async (value: RuntimeConnection, proof?: PairingProof, replaceId?: string) => {
      const next = decode(connectionSchema, {
        ...value,
        address: new URL(value.address).origin,
      })
      const previous = registryRef.current.profiles.find((item) => item.id === replaceId)
      if (replaceId && (!previous || (!proof && previous.connection.token !== next.token)))
        throw new Error('Select a saved computer and pair its new address before replacing it.')
      await openProfile(
        {
          ...runtimeProfile(next, previous?.name),
          nameIsCustom: previous ? runtimeHasCustomName(previous) : false,
          ...(previous ? { id: previous.id } : {}),
        },
        proof,
      )
    },
    [openProfile],
  )
  const switchRuntime = useCallback(
    async (id: string) => {
      const profile = registryRef.current.profiles.find((entry) => entry.id === id)
      if (!profile) throw new Error('This runtime is no longer saved')
      await openProfile(profile, undefined, true)
    },
    [openProfile],
  )
  const disconnectCurrent = useCallback(async () => {
    connecting.current++
    await flush()
    await saveRegistry((saved) => ({ ...saved, activeId: null }))
    clearConnection()
  }, [flush, saveRegistry, clearConnection])
  const disconnect = useCallback(async () => {
    if (changingConnection.current) throw new Error('Wait for the connection change to finish.')
    changingConnection.current = true
    try {
      await disconnectCurrent()
    } finally {
      changingConnection.current = false
    }
  }, [disconnectCurrent])
  const forgetRuntime = useCallback(
    async (id: string) => {
      if (changingConnection.current) throw new Error('Wait for the connection change to finish.')
      changingConnection.current = true
      try {
        const profile = registryRef.current.profiles.find((item) => item.id === id)
        if (profile) await runClientEffect(mutations.assertEmptyEffect(profile.connection))
        if (
          profile &&
          registryRef.current.activeId !== id &&
          (await readWorkspaceOutbox(profile.connection))
        )
          throw new Error(
            'This runtime has saved edits waiting to sync. Open it and retry sync or reload before forgetting it.',
          )
        connecting.current++
        if (registryRef.current.activeId === id) await disconnectCurrent()
        await saveRegistry((saved) => removeRuntime(saved, id))
        const next = {
          ...overviewsRef.current,
        }
        delete next[id]
        setOverviews(next)
        if (profile) {
          clearRuntimeRequestCache(profile.connection)
          await cacheFor(profile).clear()
        }
        caches.current.delete(id)
        cacheDirty.current.delete(id)
        cacheWrites.current.delete(id)
        cacheFailures.current.delete(id)
        pendingCacheRestore.current.delete(id)
        syncCacheError()
        // Retire this client's credential on that computer once the removal is saved.
        return profile
          ? await runClientEffect(
              createRuntimeClient(profile.connection)
                .requestEffect('/api/devices/revoke-self', {}, responses.ok, {
                  method: 'POST',
                  timeoutMs: 4000,
                })
                .pipe(Effect.match({ onFailure: () => false, onSuccess: () => true })),
            )
          : true
      } finally {
        changingConnection.current = false
      }
    },
    [disconnectCurrent, saveRegistry, cacheFor, mutations, syncCacheError],
  )
  // Explicit-owner requests never borrow the currently active connection.
  const readRuntimeEffect = useCallback<WorkspaceContextValue['readRuntimeEffect']>(
    (profile, path, input, schema, method) =>
      Effect.gen(function* () {
        const check = Effect.try({ try: () => assertProfile(profile), catch: connectionError })
        yield* check
        if (
          requestNeedsWorkspaceSync(path, method, input) &&
          connectionRef.current?.address === profile.connection.address &&
          connectionRef.current.token === profile.connection.token
        ) {
          const taskId = requestWorkspaceTask(path, input)
          yield* taskId ? synchronization.flushTaskEffect(taskId) : synchronization.flushEffect()
          yield* check
        } else if (
          connectionRef.current?.address === profile.connection.address &&
          connectionRef.current.token === profile.connection.token
        ) {
          const dependency = requestReadWorkspaceDependency(path, input, method)
          if (dependency) {
            yield* synchronization.flushReadEffect(dependency)
            yield* check
          }
        }
        const value = yield* mutations.requestEffect(
          profile.connection,
          path,
          input,
          schema,
          method,
        )
        yield* check
        return value
      }),
    [assertProfile, synchronization, mutations],
  )
  const readRuntime = useCallback<WorkspaceContextValue['readRuntime']>(
    (profile, path, input, schema, method) =>
      runClientEffect(readRuntimeEffect(profile, path, input, schema, method)),
    [readRuntimeEffect],
  )
  const runtimeReadCache = useCallback(
    (profile: RuntimeProfile) => {
      assertProfile(profile)
      return cacheFor(profile)
    },
    [assertProfile, cacheFor],
  )
  const refreshRuntimeRef = useRef<((profile: RuntimeProfile) => Promise<void>) | null>(null)
  const requestEffect = useCallback<WorkspaceRequestEffect>(
    (path, input, schema, method) =>
      Effect.gen(function* () {
        const target = connection
        const check = Effect.try({
          try: () => {
            if (target !== connectionRef.current)
              throw new Error('Runtime connection changed. Reopen this view before continuing.')
          },
          catch: connectionError,
        })
        yield* check
        if (!target) return yield* Effect.fail(new Error('Connect to a runtime first'))
        if (requestNeedsWorkspaceSync(path, method, input)) {
          const taskId = requestWorkspaceTask(path, input)
          yield* taskId ? synchronization.flushTaskEffect(taskId) : synchronization.flushEffect()
        } else {
          const dependency = requestReadWorkspaceDependency(path, input, method)
          if (dependency) yield* synchronization.flushReadEffect(dependency)
        }
        yield* check
        const value = yield* mutations.requestEffect(target, path, input, schema, method)
        yield* check
        if (path === '/api/agents/settings/save' || path === '/api/agents/settings/organization') {
          const owner = registryRef.current.profiles.find(
            (entry) =>
              entry.id === registryRef.current.activeId &&
              sameRuntimeConnection(entry.connection, target),
          )
          if (owner && refreshRuntimeRef.current)
            yield* Effect.tryPromise(() => refreshRuntimeRef.current!(owner)).pipe(
              Effect.catch(() => Effect.void),
            )
        }
        return value
      }),
    [connection, synchronization, mutations],
  )
  const request = useCallback<WorkspaceRequest>(
    (path, input, schema, method, options) =>
      runClientEffect(requestEffect(path, input, schema, method), options?.signal),
    [requestEffect],
  )
  const discardAndReload = useCallback(async () => {
    const target = connection
    if (synchronization.isSending())
      throw new Error('Wait for the current sync attempt to finish before reloading.')
    if (!target || target !== connectionRef.current) throw new Error('Runtime connection changed')
    const profile = registryRef.current.profiles.find(
      (entry) =>
        entry.id === registryRef.current.activeId &&
        sameRuntimeConnection(entry.connection, target),
    )
    if (!profile) throw new Error('This runtime is no longer saved')
    const stillSelected = () =>
      registryRef.current.activeId === profile.id &&
      !!resolveRuntimeTarget(registryRef.current.profiles, profile)
    const attempt = ++connecting.current
    const checkpoint = synchronization.checkpoint()
    const value = await createRuntimeClient(target).request(
      runtimeSnapshotPath(target),
      undefined,
      snapshotSchema,
      { method: 'GET' },
    )
    if (target !== connectionRef.current || attempt !== connecting.current || !stillSelected())
      throw new Error('Runtime connection changed')
    if (synchronization.isSending() || synchronization.checkpoint().version !== checkpoint.version)
      throw new Error(
        'Edits or sync activity changed while reloading. Review the current changes and try again.',
      )
    // A failed backup must leave the unsent queue and workspace intact.
    await writeWorkspaceDocument(
      `${storageKey}.unsent-backup.${encodeURIComponent(profile.id)}`,
      encodeWorkspace(current.current),
    )
    if (
      target !== connectionRef.current ||
      attempt !== connecting.current ||
      !stillSelected() ||
      synchronization.isSending() ||
      synchronization.checkpoint().version !== checkpoint.version
    )
      throw new Error('The workspace changed while backing up. Review changes before reloading.')
    await synchronization.discard(checkpoint)
    if (target !== connectionRef.current || attempt !== connecting.current || !stillSelected())
      throw new Error('Runtime connection changed while reloading.')
    adopt(profile, value, true)
    updateOverview({
      ...(overviewsRef.current[profile.id] ?? idleRuntimeOverview(profile)),
      profile,
      snapshot: value,
      connected: true,
      lastSeen: new Date().toISOString(),
      error: null,
    })
  }, [adopt, connection, synchronization, updateOverview])
  const refreshRuntime = useCallback(
    async (profile: RuntimeProfile) => {
      assertProfile(profile)
      const checkpoint = synchronization.checkpoint()
      const order = (snapshotOrder.current.get(profile.id) ?? 0) + 1
      snapshotOrder.current.set(profile.id, order)
      let value: RuntimeSnapshot
      try {
        value = await readRuntime(
          profile,
          runtimeSnapshotPath(profile.connection),
          undefined,
          snapshotSchema,
          'GET',
        )
      } catch (error) {
        assertProfile(profile)
        // A failed auxiliary read does not disconnect a healthy live stream. Late cache
        // refreshes must not replace live rows during connection setup.
        if (
          snapshotOrder.current.get(profile.id) === order &&
          (isUnauthorizedRuntimeError(error) || !runtimeSyncOnline(profile.connection))
        ) {
          const message = error instanceof Error ? error.message : String(error)
          updateOverview({
            ...(overviewsRef.current[profile.id] ?? idleRuntimeOverview(profile)),
            profile,
            connected: false,
            error: message,
          })
          if (
            registryRef.current.activeId === profile.id &&
            synchronization.isCurrent(checkpoint)
          ) {
            setConnected(false)
            setSyncError(message)
          }
        }
        throw error
      }
      if (snapshotOrder.current.get(profile.id) !== order) return
      updateOverview({
        ...(overviewsRef.current[profile.id] ?? idleRuntimeOverview(profile)),
        profile,
        snapshot: value,
        connected: true,
        lastSeen: new Date().toISOString(),
        error: null,
      })
      if (registryRef.current.activeId === profile.id && synchronization.isCurrent(checkpoint)) {
        setSnapshot(value, profile.connection)
        setConnected(true)
        void runClientEffect(mutations.recoverEffect(profile.connection)).catch(() => undefined)
        synchronization.clearNetworkError(value.workspaceReconciliationSupported)
        if (synchronization.isCurrent(checkpoint)) installSnapshot(profile.connection, value)
      }
    },
    [assertProfile, readRuntime, synchronization, updateOverview, installSnapshot, mutations],
  )
  const reconciliationReads = useRef(new Set<string>())
  useEffect(() => {
    const target = connectionRef.current
    const profile = registryRef.current.profiles.find(
      (item) => item.id === registryRef.current.activeId,
    )
    if (!target || !profile) return
    const host = snapshotRef.current
    if (
      host &&
      snapshotConnection.current &&
      snapshotConnection.current.address === target.address &&
      snapshotConnection.current.token === target.token &&
      synchronization.hasSnapshot(host.revision, host.runtimeInstanceId)
    )
      installSnapshot(target, host)
    const dirty = synchronization.requiresRefresh() || mutations.requiresWorkspaceRefresh(target)
    if (!dirty || synchronization.isSending()) return
    const key = JSON.stringify([target.address, target.token])
    if (reconciliationReads.current.has(key)) return
    reconciliationReads.current.add(key)
    void refreshRuntime(profile)
      .catch(() => undefined)
      .finally(() => reconciliationReads.current.delete(key))
  }, [syncVersion, mutationVersion, refreshRuntime, installSnapshot, synchronization, mutations])
  const resolveSyncConflict = useCallback<WorkspaceContextValue['resolveSyncConflict']>(
    async (conflict, choice) => {
      const target = connectionRef.current
      const profile = registryRef.current.profiles.find(
        (item) => item.id === registryRef.current.activeId,
      )
      if (!target || !profile || synchronization.isSending())
        throw new Error('Wait for sync to finish, then review the conflict.')
      const checkpoint = synchronization.checkpoint()
      const value = await createRuntimeClient(target).request(
        runtimeSnapshotPath(target),
        undefined,
        snapshotSchema,
        { method: 'GET' },
      )
      if (
        target !== connectionRef.current ||
        !synchronization.acceptsSaved(checkpoint) ||
        !synchronization.acceptsRevision(value.revision, value.runtimeInstanceId)
      )
        throw new Error('The workspace changed. Review the current conflicts.')
      setSnapshot(value, target)
      const resolved = await synchronization.resolve(conflict, choice, value.workspace, checkpoint)
      if (target !== connectionRef.current)
        throw new Error('Runtime connection changed while resolving edits.')
      install(resolved)
      if (!synchronization.conflicts(value.workspace).length) {
        await synchronization.flush()
        await refreshRuntime(profile)
      }
    },
    [synchronization, install, refreshRuntime, setSnapshot],
  )
  const refreshRuntimesEffect = useCallback(
    () =>
      Effect.gen(function* () {
        yield* Effect.forEach(
          registryRef.current.profiles,
          (profile) =>
            Effect.gen(function* () {
              // The active connection has its own scoped stream and fallback poller. Fleet
              // discovery must not supersede their reads or publish a competing offline state.
              if (profile.id === registryRef.current.activeId || busyHosts.current.has(profile.id))
                return
              busyHosts.current.add(profile.id)
              const checkpoint = synchronization.checkpoint()
              const order = (snapshotOrder.current.get(profile.id) ?? 0) + 1
              snapshotOrder.current.set(profile.id, order)
              const valid = () => !!resolveRuntimeTarget(registryRef.current.profiles, profile)
              const receiveSnapshot = (value: RuntimeOverview) => {
                if (!valid() || snapshotOrder.current.get(profile.id) !== order) return
                updateOverview(value)
                if (
                  registryRef.current.activeId !== profile.id ||
                  !synchronization.isCurrent(checkpoint)
                )
                  return
                setConnected(value.connected)
                if (value.connected && value.snapshot) {
                  setSnapshot(value.snapshot, profile.connection)
                  synchronization.clearNetworkError(value.snapshot.workspaceReconciliationSupported)
                  if (synchronization.isCurrent(checkpoint))
                    installSnapshot(profile.connection, value.snapshot)
                } else setSyncError(value.error)
              }
              yield* Effect.gen(function* () {
                const value = yield* loadRuntimeOverviewEffect(
                  profile,
                  overviewsRef.current[profile.id],
                  receiveSnapshot,
                  true,
                  runtimeSyncOnline(profile.connection),
                  { loadPulls: false },
                )
                if (!valid()) return
                const previous = overviewsRef.current[profile.id]
                if (snapshotOrder.current.get(profile.id) !== order && previous) {
                  updateOverview({
                    ...value,
                    snapshot: previous.snapshot,
                    connected: previous.connected,
                    lastSeen: previous.lastSeen,
                    error: previous.error,
                  })
                } else {
                  updateOverview(value)
                  if (!value.connected) receiveSnapshot(value)
                }
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    busyHosts.current.delete(profile.id)
                  }),
                ),
              )
            }),
          { concurrency: 3, discard: true },
        )
        yield* loadFleetPullOverviewsEffect(
          registryRef.current.profiles.flatMap((profile) => {
            const entry = currentRuntimeOverview(profile, overviewsRef.current[profile.id])
            return entry ? [entry] : []
          }),
          (value) => {
            const previous = overviewsRef.current[value.profile.id]
            if (
              !previous ||
              previous.profile.connection.token !== value.profile.connection.token ||
              previous.profile.connection.address !== value.profile.connection.address ||
              !previous.snapshot ||
              !value.snapshot ||
              pullOverviewScope(previous.snapshot.workspace.repositories) !==
                pullOverviewScope(value.snapshot.workspace.repositories) ||
              !resolveRuntimeTarget(registryRef.current.profiles, value.profile)
            )
              return
            updateOverview({ ...previous, pulls: value.pulls, pullError: value.pullError })
          },
        )
      }),
    [installSnapshot, synchronization, updateOverview],
  )
  const refreshRuntimes = useCallback(
    () => runClientEffect(refreshRuntimesEffect()),
    [refreshRuntimesEffect],
  )
  useEffect(() => {
    if (!ready) return
    for (const profile of runtimeRegistry.profiles)
      void runClientEffect(mutations.recoverEffect(profile.connection)).catch(() => undefined)
  }, [ready, runtimeRegistry.profiles, mutations])
  const retrySync = useCallback(async () => {
    if (connection !== connectionRef.current) throw new Error('Runtime connection changed')
    if (pendingCacheRestore.current.size)
      await runClientEffect(recoverOfflineCachesEffect()).catch(() => undefined)
    if (connection) retryRuntimeSync(connection)
    failedPresetRequests.current.clear()
    setPresetSyncError(null)
    sharedStateSync.current?.retry()
    if (connection) await runClientEffect(mutations.recoverEffect(connection, true))
    await synchronization.retry()
    const profile = registryRef.current.profiles.find(
      (item) => item.id === registryRef.current.activeId,
    )
    if (profile) await refreshRuntime(profile)
    await refreshRuntimes()
  }, [
    connection,
    synchronization,
    refreshRuntimes,
    refreshRuntime,
    mutations,
    recoverOfflineCachesEffect,
  ])
  useEffect(() => {
    if (bootstrapped.current) return
    bootstrapped.current = true
    let disposed = false
    const commands = clientTaskScope()
    const native = <A,>(run: () => A | Promise<A>) =>
      Effect.tryPromise({
        try: () => Promise.resolve(run()),
        catch: connectionError,
      })
    const restore = Effect.gen(function* () {
      let restoredWorkspaceDocument: string | null = null
      yield* Effect.gen(function* () {
        const saved = yield* native(() => readWorkspaceDocument(storageKey))
        if (saved) {
          const decoded = yield* Effect.try({
            try: () => decodeWorkspace(saved),
            catch: connectionError,
          })
          install(decoded)
          restoredWorkspaceDocument = saved
        }
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            writable.current = false
            setStorageIssue(
              'workspaceLoad',
              `Saved workspace could not be loaded and has not been overwritten. ${error.message}`,
            )
          }),
        ),
      )
      // A locked keychain or missing Linux keyring must not leave the workbench on
      // "Opening workspace…" forever; continue read-only with no saved computers.
      let registry = yield* native(readRuntimeRegistry).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            registryWritable.current = false
            setStorageIssue(
              'registryLoad',
              `Saved computers could not be loaded. Connection changes cannot be saved until the app restarts. ${error.message}`,
            )
            return emptyRegistry()
          }),
        ),
      )
      // This is the baseline for this window's edits, not a newly created registry.
      // Install it before asynchronous startup work can trigger connection persistence.
      setRegistry(selectRegistry(registry))
      let cached: Record<string, RuntimeSnapshot> = {}
      yield* Effect.try({
        try: () => {
          const saved = localStorage.getItem(snapshotKey)
          if (saved)
            cached = decode(
              Schema.Record(Schema.String, Schema.mutableKey(snapshotSchema)),
              JSON.parse(saved),
            )
        },
        catch: connectionError,
      }).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            setStorageIssue(
              'cacheMigration',
              'Saved device cache could not be loaded. Reconnect to refresh it.',
            )
          }),
        ),
      )
      let firstLocalConnection: RuntimeConnection | null = null
      const desktop = decodeResult(
        mutableStruct({
          dovo: mutableStruct({
            runtimeConnection: Schema.Unknown.pipe(
              Schema.refine(
                (value): value is (...args: unknown[]) => unknown => typeof value === 'function',
              ),
            ),
          }),
        }),
        window,
      )
      const restoreLocal = Effect.gen(function* () {
        if (!desktop.success) return
        const connection = yield* native(() => desktop.data.dovo.runtimeConnection())
        const local = yield* Effect.try({
          try: () => runtimeProfile(decode(connectionSchema, connection)),
          catch: connectionError,
        })
        localOwnerToken.current = local.connection.token
        const saved = registryRef.current
        const firstConnection = !saved.profiles.length
        const previousLocal = saved.profiles.find(
          (profile) => profile.connection.token === local.connection.token,
        )
        if (!runtimeId || previousLocal?.id === runtimeId) {
          const profile = previousLocal
            ? {
                ...previousLocal,
                connection: { ...previousLocal.connection, ...local.connection },
                id: previousLocal.id,
                name: previousLocal.name,
                nameIsCustom: runtimeHasCustomName(previousLocal),
              }
            : local
          if (firstConnection) registry = upsertRuntime(saved, profile)
          else if (saved.activeId === profile.id && !changingConnection.current) {
            // Bind the current local address through normal outbox migration. The cached
            // workspace is already visible while Electron finishes starting its runtime.
            yield* openProfileEffect(profile)
          } else if (!runtimeId) {
            yield* native(() => saveRegistry((latest) => upsertRuntime(latest, profile, false)))
          }
        }
        if (firstConnection) firstLocalConnection = local.connection
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!disposed) setSyncError(`Could not restore the local connection. ${error.message}`)
          }),
        ),
      )
      const deferredLocal = registry.profiles.length > 0
      if (!deferredLocal) yield* restoreLocal
      registry = selectRegistry(registry)
      // A thread window only selects its owning runtime in memory. Opening it must
      // not overwrite the main window's saved selection or connection metadata.
      if (!runtimeId) yield* native(() => saveRegistry(() => registry))
      else setRegistry(registry)
      if (runtimeId && !registry.activeId)
        setStorageIssue(
          'detachedMissing',
          'This thread’s computer is no longer saved. Pair it again in the main window.',
        )
      let migrated = true
      const restoreCache = (profile: RuntimeProfile) =>
        Effect.gen(function* () {
          let lastSeen: string | null = null
          let pulls: RuntimeOverview['pulls'] = null
          yield* Effect.gen(function* () {
            const stored = yield* cacheFor(profile).readEffect(
              'snapshot',
              runtimeSnapshotCacheSchema,
            )
            if (stored) {
              cached[profile.id] = stored.value.snapshot
              lastSeen = stored.value.lastSeen
              pulls = stored.value.pulls ? { ...stored.value.pulls, partial: true } : null
            } else if (cached[profile.id])
              yield* cacheFor(profile).writeEffect('snapshot', {
                snapshot: cached[profile.id],
                lastSeen: null,
                pulls: null,
              })
            pendingCacheRestore.current.delete(profile.id)
            cacheFailures.current.delete(profile.id)
            syncCacheError()
          }).pipe(
            Effect.catch(() =>
              Effect.sync(() => {
                migrated = false
                pendingCacheRestore.current.add(profile.id)
                cacheFailures.current.set(
                  profile.id,
                  'Saved device cache could not be loaded. Reconnect to refresh it.',
                )
                syncCacheError()
              }),
            ),
          )
          if (disposed) return
          const previous = currentRuntimeOverview(profile, overviewsRef.current[profile.id])
          const entry = previous ?? idleRuntimeOverview(profile)
          const value = cached[profile.id]
          const restored = value
            ? hydrateOfflineOverview(entry, { snapshot: value, lastSeen, pulls })
            : entry
          if (restored.snapshot) cached[profile.id] = restored.snapshot
          if (restored !== previous) updateOverview(restored)
        })
      const active = registry.profiles.find((profile) => profile.id === registry.activeId)
      if (active) yield* restoreCache(active)
      const restoreInactive = Effect.gen(function* () {
        yield* Effect.forEach(
          registry.profiles.filter((profile) => profile.id !== active?.id),
          restoreCache,
          { concurrency: 3, discard: true },
        )
        if (migrated)
          yield* native(() => localStorage.removeItem(snapshotKey)).pipe(
            Effect.tap(() => Effect.sync(() => setStorageIssue('cacheMigration', null))),
            Effect.catch((error) =>
              Effect.sync(() => {
                if (!disposed)
                  setStorageIssue(
                    'cacheMigration',
                    `Could not finish migrating the device cache. ${error.message}`,
                  )
              }),
            ),
          )
        yield* refreshRuntimesEffect().pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (!disposed) setSyncError(String(error))
            }),
          ),
        )
      })
      const continueStartup = () => {
        if (deferredLocal) void commands.run(restoreLocal)
        void commands.run(restoreInactive)
      }
      if (active) {
        const outbox = yield* native(() => readWorkspaceOutbox(active.connection))
        const legacyRecovery = `${storageKey}.before-outbox-migration`
        if (
          !outbox &&
          restoredWorkspaceDocument &&
          !(yield* native(() => readWorkspaceDocument(legacyRecovery)))
        ) {
          const document = restoredWorkspaceDocument
          yield* native(() => writeWorkspaceDocument(legacyRecovery, document)).pipe(
            Effect.uninterruptible,
          )
          if (
            !cached[active.id] ||
            encodeWorkspace(current.current) !== encodeWorkspace(cached[active.id].workspace)
          )
            setStorageIssue(
              'legacyRecovery',
              'A previous local workspace differs from the saved host snapshot. It has been preserved in a recovery backup instead of replaying unverified changes.',
            )
        }
        adopt(active, cached[active.id] ?? null, false, outbox)
        const initialWorkspace = current.current
        setReady(true)
        continueStartup()
        if (firstLocalConnection) {
          const localConnection = firstLocalConnection
          yield* Effect.gen(function* () {
            const initial = yield* createRuntimeClient(localConnection).requestEffect(
              runtimeSnapshotPath(localConnection),
              undefined,
              snapshotSchema,
              { method: 'GET' },
            )
            if (
              initial.owner &&
              !initial.workspace.agents.length &&
              !initial.workspace.repositories.some((repo) => repo.kind !== 'scratch') &&
              !initial.workspace.tasks.length
            )
              yield* createRuntimeClient(localConnection)
                .requestEffect('/api/workspace/import', initialWorkspace, responses.ok)
                .pipe(Effect.uninterruptible)
          }).pipe(Effect.catch((error) => Effect.sync(() => setSyncError(error.message))))
        }
        const localSelection =
          desktop.success &&
          ['localhost', '127.0.0.1', '[::1]'].includes(new URL(active.connection.address).hostname)
        if (!outbox && !(deferredLocal && localSelection))
          yield* openProfileEffect(active).pipe(
            Effect.catch((error) => Effect.sync(() => setSyncError(error.message))),
          )
      }
      setReady(true)
      if (!active) continueStartup()
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (!disposed) setSyncError(error.message)
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (!disposed) {
            setReady(true)
            setRestoringConnection(false)
          }
        }),
      ),
    )
    void commands.run(restore)
    return () => {
      disposed = true
      bootstrapped.current = false
      void commands.stop()
    }
  }, [
    adopt,
    install,
    openProfileEffect,
    refreshRuntimesEffect,
    saveRegistry,
    updateOverview,
    cacheFor,
    runtimeId,
    selectRegistry,
    setStorageIssue,
    syncCacheError,
  ])
  useEffect(() => {
    if (!ready || !writable.current) return
    // Coalesce streaming frames instead of validating/encoding the entire history on every
    // text append. Mutation outboxes are persisted separately; this is the local fallback view.
    const save = () => {
      let encoded: string
      try {
        encoded = encodeWorkspace(current.current)
      } catch (error) {
        setStorageIssue(
          'workspaceSave',
          `Could not save workspace. Keep this window open. ${error instanceof Error ? error.message : String(error)}`,
        )
        return
      }
      void writeWorkspaceDocument(storageKey, encoded).then(
        () => setStorageIssue('workspaceSave', null),
        () => setStorageIssue('workspaceSave', 'Could not save workspace. Keep this window open.'),
      )
    }
    const timer = setTimeout(save, 500)
    const background = () => {
      if (document.visibilityState === 'hidden') save()
    }
    document.addEventListener('visibilitychange', background)
    window.addEventListener('pagehide', save)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', background)
      window.removeEventListener('pagehide', save)
    }
  }, [workspace, ready, setStorageIssue])
  useEffect(() => {
    if (!connection) return
    let stopped = false
    const id =
      registryRef.current.profiles.find(
        (profile) =>
          profile.connection.address === connection.address &&
          profile.connection.token === connection.token,
      )?.id ?? runtimeProfile(connection).id
    let wakeFallback = () => {}
    let fallbackRequest: AbortController | undefined
    let unauthorized = false
    const live = startRuntimeSync(connection, {
      onConnection: (latest) => {
        if (stopped || latest.token !== localOwnerToken.current || changingConnection.current)
          return
        void connect(latest, undefined, id).catch((error: unknown) => {
          if (!stopped)
            setSyncError(
              error instanceof Error ? error.message : 'Could not reconnect the local runtime.',
            )
        })
      },
      onError: (message) => {
        if (stopped) return
        setConnected(false)
        setSyncError(message)
        const previous = overviewsRef.current[id]
        if (previous) updateOverview({ ...previous, connected: false, error: message })
      },
      active: () => inputPreview || document.visibilityState === 'visible',
      onWake: () => wakeFallback(),
      onStatus: (status) => {
        if (status === 'unauthorized') unauthorized = true
        else if (status === 'live') unauthorized = false
        wakeFallback()
      },
      onSnapshot: (value) => {
        if (stopped || !synchronization.acceptsRevision(value.revision, value.runtimeInstanceId))
          return
        unauthorized = false
        const checkpoint = synchronization.checkpoint()
        snapshotOrder.current.set(id, (snapshotOrder.current.get(id) ?? 0) + 1)
        fallbackRequest?.abort()
        setSnapshot(value, connection)
        setConnected(true)
        void runClientEffect(mutations.recoverEffect(connection)).catch(() => undefined)
        synchronization.clearNetworkError(value.workspaceReconciliationSupported)
        if (synchronization.isCurrent(checkpoint)) installSnapshot(connection, value)
        const profile = resolveRuntimeTarget(registryRef.current.profiles, { id, connection })
        if (profile)
          updateOverview({
            ...(overviewsRef.current[id] ?? idleRuntimeOverview(profile)),
            profile,
            snapshot: value,
            connected: true,
            lastSeen: new Date().toISOString(),
            error: null,
          })
      },
    })
    const poll = Effect.suspend(() => {
      if (
        unauthorized ||
        live.shared ||
        live.online() ||
        (!inputPreview && document.visibilityState !== 'visible') ||
        busySnapshots.current.has(id)
      )
        return Effect.void
      busySnapshots.current.add(id)
      const order = (snapshotOrder.current.get(id) ?? 0) + 1
      snapshotOrder.current.set(id, order)
      const checkpoint = synchronization.checkpoint()
      const controller = new AbortController()
      fallbackRequest = controller
      return Effect.gen(function* () {
        // A large workspace on a slow link needs longer than a small one on a LAN. Allow three
        // times the last successful read, between 10 and 60 seconds.
        const startedAt = Date.now()
        const response = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              createRuntimeClient(connection).request(
                runtimeSnapshotPath(connection),
                undefined,
                snapshotSchema,
                {
                  method: 'GET',
                  signal: controller.signal,
                  timeoutMs: Math.min(
                    60000,
                    Math.max(10000, (snapshotDurations.current.get(id) ?? 0) * 3),
                  ),
                },
              ),
            catch: connectionError,
          }),
        )
        if (Result.isSuccess(response)) {
          snapshotDurations.current.set(id, Date.now() - startedAt)
          const value = response.success
          if (
            stopped ||
            !synchronization.isCurrent(checkpoint) ||
            snapshotOrder.current.get(id) !== order
          )
            return
          setSnapshot(value, connection)
          setConnected(true)
          void runClientEffect(mutations.recoverEffect(connection)).catch(() => undefined)
          synchronization.clearNetworkError(value.workspaceReconciliationSupported)
          if (synchronization.isCurrent(checkpoint)) installSnapshot(connection, value)
          const profile = resolveRuntimeTarget(registryRef.current.profiles, { id, connection })
          if (profile)
            updateOverview({
              ...(overviewsRef.current[id] ?? idleRuntimeOverview(profile)),
              profile,
              snapshot: value,
              connected: true,
              lastSeen: new Date().toISOString(),
              error: null,
            })
        } else {
          if (controller.signal.aborted) return
          const error = response.failure
          if (error instanceof RuntimeRequestError && error.status === 401) unauthorized = true
          if (connection.token === localOwnerToken.current) {
            const recovered = yield* Effect.result(
              Effect.tryPromise({
                try: async () => {
                  const bridge = decodeResult(
                    mutableStruct({
                      dovo: mutableStruct({
                        runtimeConnection: Schema.Unknown.pipe(
                          Schema.refine(
                            (value): value is () => Promise<unknown> => typeof value === 'function',
                          ),
                        ),
                      }),
                    }),
                    window,
                  )
                  if (!bridge.success) return false
                  const latest = decode(
                    connectionSchema,
                    await bridge.data.dovo.runtimeConnection(),
                  )
                  if (latest.token !== connection.token || latest.address === connection.address)
                    return false
                  await connect(latest, undefined, id)
                  return true
                },
                catch: connectionError,
              }),
            )
            if (Result.isSuccess(recovered) && recovered.success) return
          }
          if (
            !stopped &&
            synchronization.isCurrent(checkpoint) &&
            snapshotOrder.current.get(id) === order
          ) {
            const message = error instanceof Error ? error.message : String(error)
            setConnected(false)
            setSyncError(message)
            const previous = overviewsRef.current[id]
            if (previous)
              updateOverview({
                ...previous,
                connected: false,
                error: message,
              })
          }
          // Already published above; failing only lets the poller back off.
          return yield* Effect.fail(error)
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            busySnapshots.current.delete(id)
            if (fallbackRequest === controller) fallbackRequest = undefined
          }),
        ),
      )
    })
    const overview = overviewsRef.current[id]
    const hasWarmConnection = Boolean(overview?.connected && overview.snapshot && overview.lastSeen)
    const polling = startPolling(poll, {
      enabled: () =>
        !unauthorized &&
        !live.shared &&
        !live.online() &&
        (inputPreview || document.visibilityState === 'visible'),
      interval: 1000,
      // Skip an immediate redundant HTTP /api/snapshot when switching to an already-connected
      // runtime so startRuntimeSync can connect first; cold or offline starts poll immediately.
      immediate: !hasWarmConnection,
      // An unreachable host is not hammered every second; returning or reconnecting retries at once.
      backoff: connection.token === localOwnerToken.current ? 2000 : 10000,
      onError: () => {},
    })
    wakeFallback = polling.wake
    const wake = () => {
      if (document.visibilityState === 'visible') live.refresh()
      // Hidden windows park the fallback timer; becoming visible resumes it immediately.
      if (!unauthorized) polling.refresh()
    }
    const handleOnline = () => {
      // Network regain invalidates stale routes and zombie sockets immediately.
      unauthorized = false
      resetRuntimeNetworkRoutes()
      live.retry()
      polling.refresh()
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      stopped = true
      fallbackRequest?.abort()
      live.stop()
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
      void polling.stop()
    }
  }, [
    connection,
    connect,
    installSnapshot,
    synchronization,
    updateOverview,
    inputPreview,
    mutations,
  ])
  useEffect(() => {
    if (!ready) return
    const polling = startPolling(
      Effect.suspend(() =>
        inputPreview || document.visibilityState === 'visible'
          ? refreshRuntimesEffect()
          : Effect.void,
      ),
      {
        interval: inputPreview ? 3000 : backgroundActivity === 'reduced' ? 120000 : 30000,
        immediate: false,
        onError: (error) => setSyncError(String(error)),
      },
    )
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      void polling.stop()
      document.removeEventListener('visibilitychange', polling.refresh)
    }
  }, [ready, refreshRuntimesEffect, inputPreview, backgroundActivity])
  useEffect(() => {
    let flush = false
    for (const entry of Object.values(overviews)) {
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
  }, [overviews, mutationVersion, mutations])
  const visibleWorkspace = useMemo(() => {
    const preview = previewWorkspace(
      workspace,
      connection,
      previews.filter((item) => !snapshot || !taskPreviewConfirmed(item, snapshot, previews)),
    )
    if (!connection) return preview
    const tasks = mutations.pendingTasks(connection, preview.tasks)
    return tasks === preview.tasks ? preview : { ...preview, tasks }
  }, [workspace, connection, previews, snapshot, mutationVersion, mutations])
  useEffect(() => {
    setPreviews((items) => {
      const next = items.filter((item) => {
        const profile = runtimeRegistry.profiles.find(
          (profile) =>
            profile.connection.address === item.connection.address &&
            profile.connection.token === item.connection.token,
        )
        if (!profile) return false
        const snapshot = overviews[profile.id]?.snapshot
        return !snapshot || !taskPreviewConfirmed(item, snapshot, items)
      })
      return next.length === items.length ? items : next
    })
  }, [previews, overviews, runtimeRegistry.profiles])
  const visibleRuntimes = useMemo(
    () =>
      visibleRuntimeOverviews(runtimeRegistry.profiles, overviews, previews).map((entry) => {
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
    [runtimeRegistry.profiles, overviews, previews, mutationVersion, mutations],
  )
  const visibleRuntimesRef = useRef(visibleRuntimes)
  visibleRuntimesRef.current = visibleRuntimes
  const presetSyncKey = useMemo(
    () =>
      visibleRuntimes
        .map(
          (entry) =>
            `${entry.profile.id}:${entry.connected ? '1' : '0'}:${entry.snapshot?.defaults?.globalModelPreferencesUpdatedAt ?? 0}:${(entry.snapshot?.workspace.agents ?? []).map((a) => `${a.id}:${a.globalPreset ? '1' : '0'}:${a.model}:${a.provider}:${a.permission}`).join(',')}`,
        )
        .join('|'),
    [visibleRuntimes],
  )
  useEffect(() => {
    const currentRuntimes = visibleRuntimesRef.current
    const publishError = () =>
      setPresetSyncError(Array.from(failedPresetRequests.current.values()).at(-1)?.error ?? null)
    for (const id of failedPresetRequests.current.keys())
      if (!currentRuntimes.some((entry) => entry.profile.id === id))
        failedPresetRequests.current.delete(id)
    for (const entry of currentRuntimes) {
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
          return refreshRuntime(entry.profile)
        })
        .catch((error: unknown) => {
          if (
            resolveRuntimeTarget(registryRef.current.profiles, entry.profile) &&
            overviewsRef.current[entry.profile.id]?.connected
          )
            failedPresetRequests.current.set(entry.profile.id, {
              fingerprint,
              error: `${runtimeComputerName(entry)}: ${error instanceof Error ? error.message : String(error)}`,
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
    presetSyncKey,
    readRuntime,
    refreshRuntime,
  ])
  const refreshSharedRuntime = useRef(refreshRuntime)
  refreshSharedRuntime.current = refreshRuntime
  refreshRuntimeRef.current = refreshRuntime
  const sharedStateInput = useRef({ targets: visibleRuntimes, ready, inputPreview })
  sharedStateInput.current = { targets: visibleRuntimes, ready, inputPreview }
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
      storage: browserSharedStateStorage,
      createReplicaId: () => `app:${randomUUID()}`,
      readShared: () => readAppPreferences().sharedScopedSettings,
      readOrganizations: () => readAppPreferences().sharedOrganizations,
      publishOrganizations: (sharedOrganizations) => updateAppPreferences({ sharedOrganizations }),
      readPinnedTabs: () => readAppPreferences().sharedPinnedTabs,
      publishPinnedTabs: (sharedPinnedTabs) => updateAppPreferences({ sharedPinnedTabs }),
      readBrowserProfiles: () => readAppPreferences().sharedBrowserProfiles,
      publishBrowserProfiles: (sharedBrowserProfiles) =>
        updateAppPreferences({ sharedBrowserProfiles }),
      readOverviewSections: () => readAppPreferences().sharedOverviewSections,
      publishOverviewSections: (sharedOverviewSections) =>
        updateAppPreferences({ sharedOverviewSections }),
      publish: (shared) =>
        updateAppPreferences({
          sharedScopedSettings: mergeSharedSettings(
            readAppPreferences().sharedScopedSettings,
            shared,
          ),
        }),
      error: setSettingsSyncError,
      intervalMs: backgroundActivity === 'reduced' ? 120000 : 30000,
      request,
      refreshed: (profile) => refreshSharedRuntime.current(profile),
    })
    sharedStateSync.current = synchronization
    const update = () => {
      const input = sharedStateInput.current
      synchronization.update(
        input.targets,
        input.ready && (input.inputPreview || document.visibilityState === 'visible'),
      )
    }
    const retry = () => {
      update()
      synchronization.retry()
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('online', retry)
    window.addEventListener('focus', retry)
    return () => {
      if (sharedStateSync.current === synchronization) sharedStateSync.current = null
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('online', retry)
      window.removeEventListener('focus', retry)
      void synchronization
        .stop()
        .catch((error) => console.error('Shared state cleanup failed', error))
    }
  }, [backgroundActivity, setSettingsSyncError])
  useEffect(() => {
    sharedStateSync.current?.update(
      visibleRuntimes,
      ready && (inputPreview || document.visibilityState === 'visible'),
    )
  }, [
    visibleRuntimes,
    sharedScopedSettings,
    sharedOrganizations,
    sharedPinnedTabs,
    sharedBrowserProfiles,
    sharedOverviewSections,
    ready,
    inputPreview,
  ])
  const observedBrowserProfiles = useRef<BrowserProfile[] | null>(null)
  const sharedBrowserProfilesSupported = visibleRuntimes.some(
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
      updateAppPreferences({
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
  const sharedOverviewSectionsSupported = visibleRuntimes.some(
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
      updateAppPreferences({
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
  const readCache = useMemo(
    () =>
      connection
        ? cacheFor(
            runtimeRegistry.profiles.find(
              (profile) =>
                profile.connection.address === connection.address &&
                profile.connection.token === connection.token,
            ) ?? runtimeProfile(connection),
          )
        : null,
    [connection, runtimeRegistry.profiles, cacheFor],
  )
  const pendingMessages = useCallback<WorkspaceContextValue['pendingMessages']>(
    (task, owner) => {
      const target = owner ?? connection
      if (!target) return []
      const targetSnapshot = owner
        ? (Object.values(overviewsRef.current).find((entry) =>
            sameRuntimeConnection(entry.profile.connection, owner),
          )?.snapshot ?? undefined)
        : (snapshot ?? undefined)
      return mutations.pendingMessages(target, task, targetSnapshot)
    },
    [connection, mutations, snapshot, overviews, mutationVersion],
  )
  const localRuntimeId =
    runtimeRegistry.profiles.find((profile) => profile.connection.token === localOwnerToken.current)
      ?.id ?? null
  const contextValue = useMemo(
    () => ({
      previewTask,
      workspace: visibleWorkspace,
      setWorkspace,
      ready,
      restoringConnection,
      storageError,
      connection,
      snapshot,
      connected,
      syncError:
        settingsSyncError ||
        presetSyncError ||
        syncError ||
        (connection ? mutations.status(connection).error : null),
      connect,
      cancelPairing,
      disconnect,
      request,
      requestEffect,
      flush,
      runtimeRegistry,
      activeRuntimeId: runtimeRegistry.activeId,
      localRuntimeId,
      runtimes: visibleRuntimes,
      switchRuntime,
      forgetRuntime,
      refreshRuntimes,
      refreshRuntime,
      retrySync,
      discardAndReload,
      syncConflicts: [],
      resolveSyncConflict,
      pendingMessages,
      mutationStatus,
      retryMutations,
      discardMutations,
      pendingSync:
        synchronization.hasPending() || !!(connection && mutations.status(connection).pending),
      readCache,
      readRuntime,
      readRuntimeEffect,
      runtimeReadCache,
    }),
    [
      localRuntimeId,
      mutationVersion,
      syncVersion,
      mutations,
      previewTask,
      visibleWorkspace,
      setWorkspace,
      ready,
      restoringConnection,
      storageError,
      connection,
      snapshot,
      connected,
      syncError,
      presetSyncError,
      settingsSyncError,
      connect,
      cancelPairing,
      disconnect,
      request,
      requestEffect,
      flush,
      runtimeRegistry,
      visibleRuntimes,
      switchRuntime,
      forgetRuntime,
      refreshRuntimes,
      refreshRuntime,
      retrySync,
      discardAndReload,
      resolveSyncConflict,
      pendingMessages,
      mutationStatus,
      retryMutations,
      discardMutations,
      synchronization,
      readCache,
      readRuntime,
      readRuntimeEffect,
      runtimeReadCache,
    ],
  )
  return <WorkspaceValueProvider value={contextValue}>{children}</WorkspaceValueProvider>
}

export { useWorkspace, type WorkspaceContextValue } from './context'
export {
  WorkspaceValueProvider,
  useWorkspaceSelector,
  useWorkspaceRef,
  sameWorkspaceFields,
} from './selector'
export { WorkspaceScope } from './scope'
