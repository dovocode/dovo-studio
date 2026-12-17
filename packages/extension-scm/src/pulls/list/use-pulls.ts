import { readPullPage } from '@dovo/studio-core/pull-reads'
import { mergePullPages, pullPageReadSchema } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef } from 'react'
import { Effect, Schema, Semaphore } from 'effect'
import {
  pullRepositoryKey,
  type PullProjectVisibility,
  pullListCacheKey,
  retainNewerPullSnapshot,
  type PullPage,
  publicPullSummaries,
  mutableArray,
  mutableStruct,
  pullPageSchema,
  useRepositorySources,
  startPolling,
  clientTaskScope,
  type RepositorySource,
} from '@dovo/studio-core'
import {
  useSourceReaders,
  guardedSourceRead,
  chooseSourceReader,
} from '../../connections/source-readers'
import { workSourceTargetsChanged } from '../../work/use-work-sources'
import { refreshPullPage, type CachedPullPage } from './collection-pages'
type PullSource = RepositorySource & {
  reader: RepositorySource & { readerIdentity?: string }
  destination?: string
}
type Page = CachedPullPage & { source: RepositorySource; reader: RepositorySource; error?: string }
const MAX_RETAINED_PULL_COLLECTIONS = 24
const retainedPullCollections = new Map<string, Record<string, Page>>()
function rememberPullCollection(key: string, pages: Record<string, Page>) {
  if (!Object.keys(pages).length) return
  retainedPullCollections.delete(key)
  retainedPullCollections.set(key, pages)
  while (retainedPullCollections.size > MAX_RETAINED_PULL_COLLECTIONS) {
    const oldest = retainedPullCollections.keys().next().value
    if (oldest !== undefined) retainedPullCollections.delete(oldest)
  }
}
function seedPullCollection(key: string, sources: readonly PullSource[]): Record<string, Page> {
  const saved = retainedPullCollections.get(key)
  if (!saved) return {}
  const seeded: Record<string, Page> = {}
  for (const source of sources) {
    const page = saved[source.key]
    if (page && page.source.scope === source.scope) {
      seeded[source.key] = { ...page, source, reader: source.reader }
    }
  }
  return seeded
}
const cachedPullPageSchema = mutableStruct({
  ...pullPageSchema.fields,
  firstPageIds: Schema.optional(mutableArray(Schema.String)),
})
const cacheKey = (source: PullSource, state: string) =>
  pullListCacheKey(source.repository, state, source.reader.readerIdentity)
const readPage = (source: PullSource, input: { state: string; page: number; refresh?: boolean }) =>
  guardedSourceRead(source.reader, (readGuard) => {
    const resolvedDestination = source.destination ?? readGuard.expectedDestination
    return readPullPage(
      source.reader.readCache,
      JSON.stringify([
        source.reader.scope,
        source.reader.readerIdentity ?? readGuard.expectedReaderIdentity,
        resolvedDestination,
        readGuard,
        input.state,
        input.page,
      ]),
      (knownVersion) =>
        source.reader
          .requestEffect(
            '/api/scm/pulls/overview',
            {
              ...input,
              repositoryId: source.reader.repository.id,
              ...readGuard,
              conditional: true,
              knownVersion,
            },
            pullPageReadSchema,
          )
          .pipe(
            Effect.map((response) =>
              'unchanged' in response || source.reader.key === source.key
                ? response
                : {
                    ...response,
                    destination: resolvedDestination,
                    pulls: response.pulls.map((pull) => ({
                      ...pull,
                      destination: resolvedDestination,
                    })),
                  },
            ),
          ),
      input.refresh,
    )
  })
export const pullSourceTargetsChanged = workSourceTargetsChanged
const defaultVisibility: PullProjectVisibility = {}
export function usePulls(state: string, repositoryId = '', visibility = defaultVisibility) {
  const allSources = useRepositorySources()
  const origin = allSources.find((source) => source.key === repositoryId)
  const eligible = useMemo(
    () =>
      allSources.filter((source) =>
        repositoryId
          ? source.key === repositoryId
          : visibility[pullRepositoryKey(source.repository, source.key)] !== 'hidden',
      ),
    [allSources, repositoryId, visibility],
  )
  const {
    sources: readers,
    origins,
    destinations,
    unavailable,
    refresh: refreshReaders,
  } = useSourceReaders(eligible, `pulls:${repositoryId}`, undefined, true, origin, false)
  const sources: PullSource[] = useMemo(
    () =>
      readers.flatMap((reader) => {
        const remote = pullRepositoryKey(reader.repository, reader.key)
        const source = origins.get(remote)
        return source ? [{ ...source, reader, destination: destinations.get(remote) }] : []
      }),
    [readers, origins, destinations],
  )
  // Keep request workers alive across presentation-only project updates and initial identity
  // verification completing for the same scope (guardedSourceRead already awaits discovery).
  const targets = useRef({ version: 0, list: sources })
  if (pullSourceTargetsChanged(targets.current.list, sources)) {
    targets.current = { version: targets.current.version + 1, list: sources }
  } else {
    targets.current.list = sources
  }
  const targetsVersion = targets.current.version
  const unavailableKey = JSON.stringify([...unavailable].sort())
  const remoteState = state === 'merged' ? 'closed' : state
  const retainKey = JSON.stringify(['pulls', repositoryId, remoteState])
  const [stored, setStored, pagesRef] = useApplicationState<Record<string, Page>>(() =>
    seedPullCollection(retainKey, sources),
  )
  const [busy, setBusy] = useApplicationState(
    () =>
      sources.some((source) => source.reader.connected) &&
      !Object.keys(seedPullCollection(retainKey, sources)).length,
  )
  const [revision, setRevision] = useApplicationState(0)
  const forcedRemotes = useRef(new Set<string>())
  const generation = useRef(0)
  const liveSourcesRef = useRef(new Set<string>())
  const lastState = useRef(remoteState)
  const moreRef = useRef<(key: string) => Promise<void>>(async () => {})
  const hydrateKey = JSON.stringify(
    sources.map((source) => [
      source.key,
      source.scope,
      source.reader.scope,
      source.reader.readerIdentity,
    ]),
  )
  useEffect(() => {
    const sources = targets.current.list
    const latestSource = (source: PullSource) =>
      targets.current.list.find((entry) => entry.key === source.key) ?? source
    const unavailable = new Set<string>(JSON.parse(unavailableKey))
    const current = ++generation.current
    const previousPages = pagesRef.current
    const sameState = lastState.current === remoteState
    const semaphore = Effect.runSync(Semaphore.make(1))
    const commands = clientTaskScope()
    const samePullPage = (
      previous: Page | undefined,
      source: PullSource,
      page: CachedPullPage,
      error?: string,
    ) => {
      if (!previous) return false
      if (
        previous.source.scope !== source.scope ||
        previous.reader.scope !== source.reader.scope ||
        previous.reader.connected !== source.reader.connected ||
        previous.error !== error ||
        previous.page !== page.page ||
        previous.hasMore !== page.hasMore ||
        previous.stale !== page.stale ||
        previous.refreshError !== page.refreshError ||
        previous.paginationNotice !== page.paginationNotice
      )
        return false
      return (
        previous.pulls === page.pulls ||
        JSON.stringify(previous.pulls) === JSON.stringify(page.pulls)
      )
    }
    const update = (source: PullSource, page: CachedPullPage, error?: string) => {
      if (current !== generation.current) return
      const resolved = latestSource(source)
      setStored((previous) => {
        if (samePullPage(previous[source.key], resolved, page, error)) return previous
        const next = {
          ...previous,
          [source.key]: { ...page, source: resolved, reader: resolved.reader, error },
        }
        rememberPullCollection(retainKey, next)
        return next
      })
    }
    setStored((previous) => {
      if (!sameState) {
        const seeded = seedPullCollection(retainKey, sources)
        if (Object.keys(seeded).length) return seeded
      }
      const entries = Object.entries(previous)
      const kept = entries.filter(
        ([key, page]) =>
          sameState &&
          (sources.some((source) => source.key === key && source.scope === page.source.scope) ||
            unavailable.has(pullRepositoryKey(page.source.repository, page.source.key))),
      )
      return kept.length === entries.length ? previous : Object.fromEntries(kept)
    })
    lastState.current = remoteState
    const save = (source: PullSource, page: CachedPullPage) => {
      const resolved = latestSource(source)
      return !resolved.reader.readerIdentity
        ? Effect.void
        : resolved.readCache
            .writeEffect(cacheKey(resolved, remoteState), page)
            .pipe(
              Effect.catch(() =>
                Effect.sync(() =>
                  update(resolved, page, 'PRs loaded, but could not be saved for offline use.'),
                ),
              ),
            )
    }
    // A remote that moved to another computer keeps its last rows until that computer answers.
    for (const source of sources) {
      if (pagesRef.current[source.key]) continue
      const remote = pullRepositoryKey(source.repository, source.key)
      const carried = Object.values(previousPages).find(
        (page) => pullRepositoryKey(page.source.repository, page.source.key) === remote,
      )
      if (carried && sameState)
        update(
          source,
          {
            ...carried,
            pulls: publicPullSummaries(carried.pulls),
            page: 1,
            firstPageIds: undefined,
            hasMore: false,
            stale: true,
          },
          undefined,
        )
    }
    const liveSources = new Set<string>()
    liveSourcesRef.current = liveSources
    const firstPages = new Map<string, PullPage>()
    const prefixChecked = new Map<string, number>()
    const savedPages = new Map<string, CachedPullPage>()
    const load = Effect.gen(function* () {
      if (document.visibilityState !== 'visible') return
      setBusy(
        sources.some((source) => source.reader.connected) &&
          (!!forcedRemotes.current.size ||
            !sources.some((source) => !!pagesRef.current[source.key])),
      )
      yield* Effect.forEach(
        sources.filter((source) => source.reader.connected),
        (source) =>
          Effect.gen(function* () {
            const remote = pullRepositoryKey(source.repository, source.key)
            const refresh = forcedRemotes.current.has(remote)
            const previousBeforeRead = pagesRef.current[source.key]
            const response = yield* readPage(source, { state: remoteState, page: 1, refresh })
            liveSources.add(source.key)
            // Re-read current stored depth after page 1 returns so disk hydration that finished
            // while page 1 was in flight cannot be collapsed back to a single page.
            const previous = pagesRef.current[source.key] ?? previousBeforeRead
            // Stage every opened page before publishing. Page boundaries move as PRs change.
            const laterPages: PullPage[] = []
            const changed =
              JSON.stringify(previous?.firstPageIds) !==
              JSON.stringify(response.pulls.map((pull) => String(pull.number)))
            let last = response
            const unchanged =
              !refresh &&
              previous &&
              !previous.stale &&
              !previous.refreshError &&
              !previous.error &&
              firstPages.get(source.key) === response &&
              Date.now() - (prefixChecked.get(source.key) ?? 0) < 120_000
            if (!unchanged && retainNewerPullSnapshot(previous, response, refresh) === response)
              for (let number = 2; last.hasMore && number <= (previous?.page ?? 1); number++) {
                last = yield* readPage(source, {
                  state: remoteState,
                  page: number,
                  // Later page caches may still describe the old page-one boundary.
                  refresh: refresh || changed,
                })
                laterPages.push(last)
                if (last.stale || last.refreshError) break
              }
            const page = unchanged
              ? previous
              : refreshPullPage(previous, response, laterPages, refresh)
            firstPages.set(source.key, response)
            if (!unchanged && !page.stale && !page.refreshError)
              prefixChecked.set(source.key, Date.now())
            update(source, page, page.refreshError)
            if (!page.stale && !page.refreshError && current === generation.current)
              forcedRemotes.current.delete(remote)
            if (!unchanged && savedPages.get(source.key) !== page) {
              yield* save(source, page)
              savedPages.set(source.key, page)
            }
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() =>
                update(
                  source,
                  {
                    ...(pagesRef.current[source.key] ?? { pulls: [], page: 0, hasMore: false }),
                    stale: true,
                  },
                  error.message,
                ),
              ),
            ),
          ),
        { concurrency: 3, discard: true },
      )
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (current === generation.current) setBusy(false)
        }),
      ),
    )
    const pendingMore = new Set<string>()
    const drainPendingMore = () => {
      if (current !== generation.current || !pendingMore.size) return
      const [nextKey] = pendingMore
      if (!nextKey) return
      pendingMore.delete(nextKey)
      void commands.run(semaphore.withPermits(1)(more(nextKey)).pipe(Effect.asVoid))
    }
    const polling = startPolling(
      semaphore
        .withPermits(1)(load)
        .pipe(Effect.ensuring(Effect.sync(drainPendingMore))),
      {
        interval: 30000,
        onError: () => {},
      },
    )
    const more = (key: string) =>
      Effect.gen(function* () {
        const previous = pagesRef.current[key]
        const source = sources.find((source) => source.key === key)
        if (!previous || !source?.reader.connected) return
        if (previous.error) {
          forcedRemotes.current.add(pullRepositoryKey(source.repository, source.key))
          polling.refresh()
          return
        }
        setBusy(true)
        yield* Effect.gen(function* () {
          const next = yield* readPage(source, { state: remoteState, page: previous.page + 1 })
          const page = {
            ...next,
            firstPageIds: previous.firstPageIds,
            stale: previous.stale || next.stale,
            refreshError: previous.refreshError || next.refreshError,
            pulls: mergePullPages(previous.pulls, next.pulls),
          }
          update(source, page, page.refreshError)
          yield* save(source, page)
        }).pipe(
          Effect.catch((error) => Effect.sync(() => update(source, previous, error.message))),
          Effect.ensuring(
            Effect.sync(() => {
              if (current === generation.current) setBusy(false)
            }),
          ),
        )
      }).pipe(Effect.ensuring(Effect.sync(drainPendingMore)))
    moreRef.current = (key) => {
      pendingMore.add(key)
      return commands.run(
        semaphore
          .withPermitsIfAvailable(1)(
            Effect.suspend(() => {
              if (!pendingMore.delete(key)) return Effect.void
              return more(key)
            }),
          )
          .pipe(Effect.asVoid),
      )
    }
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      generation.current++
      moreRef.current = async () => {}
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
      void commands.stop()
    }
  }, [targetsVersion, unavailableKey, remoteState, revision])
  // Hydrate offline pages once readerIdentity is known without restarting live polling.
  useEffect(() => {
    const sources = targets.current.list
    const current = generation.current
    const commands = clientTaskScope()
    const hydrated = Effect.forEach(
      sources,
      (source) =>
        Effect.gen(function* () {
          if (!source.reader.readerIdentity) return
          if (liveSourcesRef.current.has(source.key) || pagesRef.current[source.key]) return
          const cached = yield* source.readCache.readEffect(
            cacheKey(source, remoteState),
            cachedPullPageSchema,
          )
          if (
            current === generation.current &&
            cached &&
            !liveSourcesRef.current.has(source.key) &&
            !pagesRef.current[source.key]?.pulls.length
          )
            setStored((previous) =>
              previous[source.key]?.pulls.length
                ? previous
                : {
                    ...previous,
                    [source.key]: {
                      ...cached.value,
                      source,
                      reader: source.reader,
                      stale: true,
                      cachedAt: cached.value.cachedAt ?? cached.cachedAt,
                      error: pagesRef.current[source.key]?.error,
                    },
                  },
            )
        }).pipe(
          Effect.catch(() =>
            Effect.sync(() => {
              if (
                current === generation.current &&
                !liveSourcesRef.current.has(source.key) &&
                !pagesRef.current[source.key]
              )
                setStored((previous) =>
                  previous[source.key]
                    ? previous
                    : {
                        ...previous,
                        [source.key]: {
                          pulls: [],
                          page: 0,
                          hasMore: false,
                          source,
                          reader: source.reader,
                          error: 'Saved PRs could not be read from this device.',
                        },
                      },
                )
            }),
          ),
        ),
      { concurrency: 3, discard: true },
    )
    void commands.run(hydrated)
    return () => {
      void commands.stop()
    }
  }, [hydrateKey, targetsVersion, remoteState, revision])
  const refresh = () => {
    refreshReaders()
    for (const source of eligible)
      forcedRemotes.current.add(pullRepositoryKey(source.repository, source.key))
    setRevision((value) => value + 1)
  }
  const stateTransitioning = lastState.current !== remoteState
  const activeStored = stateTransitioning ? seedPullCollection(retainKey, sources) : stored
  const displayStored =
    stateTransitioning && !Object.keys(activeStored).length ? stored : activeStored
  const selectedPages = sources.flatMap((source) => {
    const page = displayStored[source.key]
    return page && page.source.scope === source.scope
      ? [
          {
            ...page,
            source,
            reader: source.reader,
            stale:
              page.stale ||
              !source.reader.connected ||
              (stateTransitioning && !Object.keys(activeStored).length),
          },
        ]
      : []
  })
  const pages = [
    ...selectedPages,
    ...Object.values(displayStored)
      .filter((page) => unavailable.has(pullRepositoryKey(page.source.repository, page.source.key)))
      .map((page) => ({
        ...page,
        stale: true,
        source: { ...page.source, connected: false },
        reader: { ...page.reader, connected: false },
        error:
          'The selected PR account is unavailable or changed. Choose a project source explicitly to continue; no other computer will take over.',
      })),
  ]
  for (const source of eligible) {
    const remote = pullRepositoryKey(source.repository, source.key)
    if (
      origins.get(remote)?.key !== source.key ||
      pages.some((page) => page.source.key === source.key)
    )
      continue
    if (
      !unavailable.has(remote) &&
      !sources.some(
        (entry) => entry.key === source.key && source.connected && !entry.reader.connected,
      )
    )
      continue
    pages.push({
      source,
      reader: { ...source, connected: false },
      pulls: [],
      page: 0,
      hasMore: false,
      stale: true,
      error: 'Choose this project source in Filters to verify its account.',
    })
  }
  return {
    sources: allSources,
    pages: pages
      .filter(
        (page) =>
          repositoryId ||
          visibility[pullRepositoryKey(page.source.repository, page.source.key)] !== 'hidden',
      )
      .map((page) =>
        visibility[pullRepositoryKey(page.source.repository, page.source.key)] === 'mine'
          ? {
              ...page,
              pulls: page.pulls.filter((pull) => pull.viewerIsAuthor === true),
              paginationNotice: page.pulls.some((pull) => pull.viewerIsAuthor === undefined)
                ? 'Some PRs have no author relationship. Verify the project account to show your PRs.'
                : page.paginationNotice,
            }
          : page,
      ),
    busy: busy || (stateTransitioning && sources.some((source) => source.reader.connected)),
    connected: sources.some((source) => source.reader.connected),
    chooseReader: async (key: string) => {
      const source = allSources.find((source) => source.key === key)
      if (!source?.connected) return
      await Effect.runPromise(
        chooseSourceReader(
          source,
          `pulls:${key}`,
          pullRepositoryKey(source.repository, source.key),
        ),
      )
      setStored((previous) =>
        Object.fromEntries(Object.entries(previous).filter(([entryKey]) => entryKey !== key)),
      )
      // Discovery can publish and finish a fast read before this continuation clears old rows.
      setRevision((value) => value + 1)
    },
    more: (key: string) => moreRef.current(key),
    refresh,
  }
}
