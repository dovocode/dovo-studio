import {
  pullArtifactDetailResponseSchema,
  pullArtifactsListResponseSchema,
  pullRevisionComparisonSchema,
  type PullArtifactCommitScope,
} from '@dovo/protocol'
import { readPullDetail } from '@dovo/studio-core/pull-reads'
import { pullDetailReadSchema, pullSectionInterval } from '@dovo/protocol'
import {
  combinePullSections,
  matchingPullSection,
  pullRevision,
  retainNewerPullSnapshot,
} from '@dovo/protocol'
import { useEffect, useRef, useMemo } from 'react'
import { Effect, Fiber } from 'effect'
import { startPolling, runClientEffect } from '@dovo/client-runtime'
import { useSourceReader } from '../../source-reader'
import * as runtimeProvider from '../../../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../../../runtime/connection/selector'
import { useApplicationState } from '../../../runtime/state/application-state'
import { pullDetailSchema, type PullDetailSection, type PullDetail as Detail } from '@dovo/protocol'
import { AppState } from 'react-native'
import { useNavigation } from '../../../shell/navigation'

function usePullSection(
  reader: ReturnType<typeof useSourceReader>,
  repositoryId: string,
  number: number,
  connectionId: string | undefined,
  section: PullDetailSection,
  enabled: boolean,
  revision?: string,
) {
  const { focused } = useNavigation()
  const { connected, readCache, repoPath, repoForge } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => {
      const repository = runtime.snapshot?.workspace.repositories.find(
        (repo) => repo.id === repositoryId,
      )
      return {
        connected: runtime.connected,
        readCache: runtime.readCache,
        repoPath: repository?.path ?? '',
        repoForge: repository?.forge,
      }
    },
    sameRuntimeSlice,
  )
  const { readEffect: request, acceptCurrentAccount: acceptReader } = reader
  const readConnected = connected
  const cacheKey = JSON.stringify([
    'pulls',
    'detail-section',
    section,
    revision,
    repositoryId,
    repoPath,
    number,
    repoForge,
    connectionId,
  ])
  const legacyCacheKey = JSON.stringify([
    'pulls',
    'detail',
    repositoryId,
    repoPath,
    number,
    repoForge,
    connectionId,
  ])
  const [state, setState, stateRef] = useApplicationState({
    scope: cacheKey,
    detail: null as Detail | null,
    error: '',
    busy: false,
    refreshing: false,
    revision: 0,
  })
  const requestedRefresh = useRef(false)
  const savedDetail = useRef<{ key: string; value: Detail } | null>(null)
  const wasConnected = useRef(readConnected)
  const setError = (error: string) => setState((current) => ({ ...current, error }))
  useEffect(() => {
    setState((current) => ({ ...current, scope: cacheKey, detail: null, error: '' }))
  }, [cacheKey, readCache])
  useEffect(() => {
    let stopped = false
    setState((current) => ({ ...current, busy: false, refreshing: false }))
    const reconnected = readConnected && !wasConnected.current
    wasConnected.current = readConnected
    // Retain loaded details without reading disk or starting timers for closed tabs.
    if (!enabled) return
    let liveLoaded = false
    let liveFinished = false
    const hydrated = Effect.runSync(
      Effect.cached(
        Effect.gen(function* () {
          if (!readCache) return
          const cached =
            (yield* readCache.readEffect(cacheKey, pullDetailSchema)) ??
            (yield* readCache.readEffect(legacyCacheKey, pullDetailSchema))
          if (cached && !stopped && !liveLoaded)
            setState((current) => ({
              ...current,
              detail: current.detail ?? {
                ...cached.value,
                stale: true,
                cachedAt: cached.value.cachedAt ?? cached.cachedAt,
              },
            }))
        }).pipe(
          Effect.catch(() =>
            Effect.sync(() => {
              if (!stopped && !liveFinished)
                setError('Saved details could not be read from this device.')
            }),
          ),
        ),
      ),
    )
    let changesLoaded = false
    let force = reconnected
    const hydration = Effect.runFork(hydrated)
    const load = Effect.gen(function* () {
      if (!enabled || !readConnected || !focused || AppState.currentState !== 'active') return
      const showRefresh = requestedRefresh.current
      const refresh = force || showRefresh
      force = false
      requestedRefresh.current = false
      // A successful diff pinned to both commit hashes cannot change. Overview polling
      // discovers pushes; explicit refresh, reconnection and scope changes still revalidate.
      if (section === 'changes' && changesLoaded && !refresh) return
      setState((current) => {
        const busy = !current.detail || showRefresh
        const refreshing = refresh && showRefresh
        return current.busy === busy && current.refreshing === refreshing
          ? current
          : { ...current, busy, refreshing }
      })
      yield* readPullDetail(
        readCache ?? request,
        JSON.stringify([
          cacheKey,
          reader.scope,
          reader.identity?.readerIdentity,
          reader.identity?.destination,
        ]),
        (knownVersion) =>
          request(
            '/api/scm/pulls/detail',
            {
              repositoryId,
              number,
              connectionId,
              refresh,
              section,
              revision,
              conditional: true,
              knownVersion,
            },
            pullDetailReadSchema,
          ),
        refresh,
      ).pipe(
        Effect.map((value) =>
          retainNewerPullSnapshot(stateRef.current.detail ?? undefined, value, refresh),
        ),
        Effect.tap((value) =>
          Effect.sync(() => {
            if (!stopped) {
              liveLoaded = true
              changesLoaded = !!(
                section === 'changes' &&
                revision &&
                value.pull.headSha &&
                value.pull.baseSha &&
                pullRevision(value) === revision &&
                !value.stale &&
                !value.refreshError &&
                !value.warnings.length
              )
              setState((current) =>
                current.detail === value && current.error === (value.refreshError ?? '')
                  ? current
                  : { ...current, detail: value, error: value.refreshError ?? '' },
              )
            }
          }),
        ),
        Effect.flatMap((value) =>
          (readCache &&
          (savedDetail.current?.key !== cacheKey || savedDetail.current.value !== value)
            ? readCache.writeEffect(cacheKey, value).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    savedDetail.current = { key: cacheKey, value }
                  }),
                ),
              )
            : Effect.void
          ).pipe(
            Effect.catch(() =>
              Effect.sync(() => {
                if (!stopped) setError('Details loaded, but could not be saved for offline use.')
              }),
            ),
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (!stopped)
              setState((current) =>
                current.busy || current.refreshing
                  ? { ...current, busy: false, refreshing: false }
                  : current,
              )
          }),
        ),
      )
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          liveFinished = true
        }),
      ),
    )
    const polling = startPolling(load, {
      interval: () =>
        stateRef.current.error ? 60_000 : pullSectionInterval(section, stateRef.current.detail),
      backoff: 120_000,
      enabled: () => readConnected && focused && AppState.currentState === 'active',
      onError: (error) => {
        if (!stopped)
          setState((current) => ({
            ...current,
            error: error.message,
            detail: current.detail ? { ...current.detail, stale: true } : null,
          }))
      },
    })
    const resumed = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        force = true
        polling.refresh()
      }
    })
    return () => {
      stopped = true
      resumed.remove()
      Effect.runFork(Fiber.interrupt(hydration))
      void polling.stop()
    }
  }, [
    repositoryId,
    number,
    cacheKey,
    legacyCacheKey,
    readConnected,
    request,
    reader.identity?.readerIdentity,
    reader.identity?.destination,
    readCache,
    state.revision,
    focused,
    enabled,
    section,
    revision,
  ])
  const refresh = () => {
    if (!readConnected || !focused) return
    requestedRefresh.current = true
    setState((current) => ({ ...current, refreshing: true, revision: current.revision + 1 }))
  }
  const invalidate = () => {
    if (readCache)
      void runClientEffect(
        readCache.removeEffect(cacheKey).pipe(
          Effect.andThen(readCache.removeEffect(legacyCacheKey)),
          Effect.catch(() =>
            Effect.sync(() =>
              setError(
                'Saved details could not be cleared. Refresh to load the latest discussion.',
              ),
            ),
          ),
        ),
      )
    refresh()
  }
  return {
    enabled,
    ready: !!(state.scope === cacheKey && state.detail),
    readConnected,
    detail:
      state.scope === cacheKey && state.detail
        ? readConnected
          ? state.detail
          : { ...state.detail, stale: true }
        : null,
    error: state.error,
    setError,
    busy: state.busy,
    refreshing: state.refreshing,
    refresh,
    invalidate,
    acceptCurrentAccount: () => {
      if (!connected) return
      void runClientEffect(
        (readCache
          ? readCache
              .removeEffect(cacheKey)
              .pipe(Effect.andThen(readCache.removeEffect(legacyCacheKey)))
          : Effect.void
        ).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              requestedRefresh.current = true
              acceptReader()
              setState((current) => ({
                ...current,
                detail: null,
                error: '',
                revision: current.revision + 1,
              }))
            }),
          ),
          Effect.catch((error) => Effect.sync(() => setError(error.message))),
        ),
      )
    },
  }
}

export function usePullDetail(
  repositoryId: string,
  number: number,
  connectionId?: string,
  options: { tab?: string; discussionInOverview?: boolean } = {},
) {
  const reader = useSourceReader(repositoryId, undefined, connectionId)
  const tab = options.tab ?? 'overview'
  const overview = usePullSection(reader, repositoryId, number, connectionId, 'overview', true)
  const revision = overview.detail ? pullRevision(overview.detail) : undefined
  const available = !!overview.detail
  const status = usePullSection(
    reader,
    repositoryId,
    number,
    connectionId,
    'status',
    available,
    revision,
  )
  const discussion = usePullSection(
    reader,
    repositoryId,
    number,
    connectionId,
    'discussion',
    available &&
      (tab === 'discussion' ||
        tab === 'checks' ||
        tab === 'changes' ||
        (tab === 'overview' && !!options.discussionInOverview)),
    revision,
  )
  const changes = usePullSection(
    reader,
    repositoryId,
    number,
    connectionId,
    'changes',
    available && tab === 'changes',
    revision,
  )
  const checks = usePullSection(
    reader,
    repositoryId,
    number,
    connectionId,
    'checks',
    available && tab === 'checks',
    revision,
  )
  const stack = usePullSection(
    reader,
    repositoryId,
    number,
    connectionId,
    'stack',
    available && overview.detail?.pull.state === 'open' && !repositoryId.startsWith('http'),
    revision,
  )
  const current = (section: typeof overview) => ({
    ...section,
    ready: matchingPullSection(overview.detail, section.detail),
  })
  const sections = {
    overview,
    status: current(status),
    discussion: current(discussion),
    changes: current(changes),
    checks: current(checks),
    stack: current(stack),
  }
  const detail = useMemo(
    () =>
      combinePullSections(overview.detail, {
        status: status.detail,
        discussion: discussion.detail,
        changes: changes.detail,
        checks: checks.detail,
        stack: stack.enabled ? stack.detail : null,
      }),
    [
      overview.detail,
      status.detail,
      discussion.detail,
      changes.detail,
      checks.detail,
      stack.enabled,
      stack.detail,
    ],
  )
  // A section can discover a push before the overview's cache expires. Refresh the overview once
  // for that discovered revision; never attach the mismatched comments or diff in the meantime.
  const discovered = [status, discussion, changes, checks, stack]
    .map((value) => value.detail)
    .find((value) => value && overview.detail && !matchingPullSection(overview.detail, value))
  const discoveredRevision = discovered ? pullRevision(discovered) : undefined
  const lastDiscovered = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (discoveredRevision && discoveredRevision !== lastDiscovered.current) {
      lastDiscovered.current = discoveredRevision
      overview.refresh()
    }
  }, [discoveredRevision])
  const active =
    tab === 'changes'
      ? changes
      : tab === 'checks'
        ? checks
        : tab === 'discussion'
          ? discussion
          : overview
  const { readEffect } = reader
  const artifacts = useMemo(
    () => ({
      list: (commitScope: PullArtifactCommitScope = 'current', expectedDestination?: string) =>
        runClientEffect(
          readEffect(
            '/api/scm/pulls/artifacts/list',
            { repositoryId, number, connectionId, commitScope, expectedDestination },
            pullArtifactsListResponseSchema,
          ),
        ),
      detail: (artifactNumber: number, expectedDestination?: string) =>
        runClientEffect(
          readEffect(
            '/api/scm/pulls/artifacts/detail',
            { repositoryId, number, connectionId, artifactNumber, expectedDestination },
            pullArtifactDetailResponseSchema,
          ),
        ),
    }),
    [readEffect, repositoryId, number, connectionId],
  )
  return {
    ...overview,
    detail,
    compareRevisions: (previousHead: string, head: string, expectedDestination?: string) =>
      runClientEffect(
        reader.readEffect(
          '/api/scm/pulls/compare-revisions',
          { repositoryId, number, connectionId, previousHead, head, expectedDestination },
          pullRevisionComparisonSchema,
        ),
      ),
    artifacts,
    sections,
    refreshing: overview.refreshing || active.refreshing,
    refresh: () => {
      for (const section of Object.values(sections)) if (section.enabled) section.refresh()
    },
    invalidate: () => {
      for (const section of Object.values(sections)) section.invalidate()
    },
  }
}
