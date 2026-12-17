import { jiraReader } from '@dovo/studio-core/jira-reads'
import type { JiraIssueFilters } from '@dovo/protocol'
import { Effect, Semaphore } from 'effect'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef } from 'react'
import {
  startPolling,
  clientTaskScope,
  forgeWorkOptionsSchema,
  forgeIssuePageSchema,
  forgePipelinePageSchema,
} from '@dovo/studio-core'
import { useIssueSources, matchesWorkSource, workRemoteKey } from './work-sources'
import {
  useSourceReaders,
  guardedSourceRead,
  chooseSourceReader,
} from '../connections/source-readers'
import {
  appendWorkPage,
  cachedWorkIssuePageSchema,
  cachedWorkPipelinePageSchema,
  loadWorkSourcePage,
  workPageCacheValue,
  workPageForOrigin,
  workSourceCacheKey,
  type WorkListSource,
  type WorkSourcePage,
} from './work-source-page'

export type WorkSourceTargetIdentity = {
  key: string
  scope: string
  readCache?: unknown
  destination?: string
  reader: {
    key: string
    scope: string
    connected: boolean
    readCache?: unknown
    readerIdentity?: string
  }
}

/** Keep request workers alive across presentation-only project updates and initial identity
 * verification completing for the same scope (sourceReadGuard already awaits discovery). */
export function workSourceTargetsChanged(
  previousList: readonly WorkSourceTargetIdentity[],
  nextList: readonly WorkSourceTargetIdentity[],
): boolean {
  if (previousList.length !== nextList.length) return true
  return nextList.some((source, index) => {
    const previous = previousList[index]
    if (
      !previous ||
      source.key !== previous.key ||
      source.scope !== previous.scope ||
      source.readCache !== previous.readCache ||
      source.reader.key !== previous.reader.key ||
      source.reader.scope !== previous.reader.scope ||
      source.reader.connected !== previous.reader.connected ||
      source.reader.readCache !== previous.reader.readCache
    )
      return true
    const identityChanged =
      previous.reader.readerIdentity !== undefined &&
      source.reader.readerIdentity !== previous.reader.readerIdentity
    const destinationChanged =
      previous.destination !== undefined && source.destination !== previous.destination
    return identityChanged || destinationChanged
  })
}

export function useWorkSources(
  mode: 'issues' | 'pipelines',
  search = '',
  sourceKind: 'issues' | 'jira' = 'issues',
  sourceKey = '',
  state = 'all',
  jiraFilters?: JiraIssueFilters,
) {
  const issueSources = useIssueSources(mode === 'issues', false)
  const allSources = useMemo(
    () =>
      issueSources.filter((source) =>
        mode === 'pipelines' || sourceKind === 'issues' ? !source.jira : !!source.jira,
      ),
    [issueSources, mode, sourceKind],
  )
  const origin = allSources.find((source) => source.key === sourceKey)
  const filterRemote = origin ? workRemoteKey(origin) : sourceKey
  const eligible = useMemo(
    () => allSources.filter((source) => matchesWorkSource(source, filterRemote)),
    [allSources, filterRemote],
  )
  const {
    sources: readers,
    origins,
    destinations,
    unavailable,
  } = useSourceReaders(
    eligible,
    `work:${mode}:${sourceKind}:${sourceKey}`,
    workRemoteKey,
    true,
    origin,
  )
  const sources: WorkListSource[] = useMemo(
    () =>
      readers.flatMap((reader) => {
        const remote = workRemoteKey(reader)
        const source = origins.get(remote)
        return source ? [{ ...source, reader, destination: destinations.get(remote) }] : []
      }),
    [readers, origins, destinations],
  )
  // Keep request workers alive across presentation-only project updates and initial identity
  // verification completing for the same scope (sourceReadGuard already awaits discovery).
  const targets = useRef({ version: 0, list: sources })
  if (workSourceTargetsChanged(targets.current.list, sources)) {
    targets.current = { version: targets.current.version + 1, list: sources }
  } else {
    targets.current.list = sources
  }
  const targetsVersion = targets.current.version
  const unavailableKey = JSON.stringify([...unavailable].sort())
  const [stored, setStored, pagesRef] = useApplicationState<Record<string, WorkSourcePage>>({})
  const generation = useRef(0)
  const moreRef = useRef<(key: string) => Promise<void>>(async () => {})
  const collection = JSON.stringify([mode, search, state, jiraFilters])
  const lastCollection = useRef(collection)
  const [busy, setBusy] = useApplicationState(false)
  const [revision, setRevision] = useApplicationState(0)
  const forceNext = useRef(false)
  useEffect(() => {
    const sources = targets.current.list
    const unavailable = new Set<string>(JSON.parse(unavailableKey))
    const current = ++generation.current
    const semaphore = Effect.runSync(Semaphore.make(1))
    const commands = clientTaskScope()
    const samePage = (
      previous: WorkSourcePage | undefined,
      source: WorkListSource,
      page: Omit<WorkSourcePage, 'source' | 'reader'>,
    ) => {
      if (!previous) return false
      if (
        previous.source.scope !== source.scope ||
        previous.reader.scope !== source.reader.scope ||
        previous.reader.connected !== source.reader.connected ||
        previous.error !== page.error ||
        previous.optionsError !== page.optionsError ||
        previous.optionsMode !== page.optionsMode ||
        previous.stale !== page.stale ||
        previous.next !== page.next ||
        previous.query !== page.query ||
        previous.loadedPages !== page.loadedPages
      )
        return false
      return (
        JSON.stringify(previous.options) === JSON.stringify(page.options) &&
        JSON.stringify(workPageCacheValue(previous)) === JSON.stringify(workPageCacheValue(page))
      )
    }
    const update = (source: WorkListSource, page: Omit<WorkSourcePage, 'source' | 'reader'>) => {
      if (current === generation.current)
        setStored((previous) =>
          samePage(previous[source.key], source, page)
            ? previous
            : {
                ...previous,
                [source.key]: { ...page, source, reader: source.reader },
              },
        )
    }
    setStored((previous) => {
      const entries = Object.entries(previous)
      const kept = entries.filter(
        ([key, page]) =>
          lastCollection.current === collection &&
          (sources.some((source) => source.key === key && source.scope === page.source.scope) ||
            unavailable.has(workRemoteKey(page.source))),
      )
      return kept.length === entries.length ? previous : Object.fromEntries(kept)
    })
    lastCollection.current = collection
    const liveSources = new Set<string>()
    const hydrated = Effect.runSync(
      Effect.cached(
        Effect.forEach(
          sources,
          (source) =>
            Effect.gen(function* () {
              if (pagesRef.current[source.key]) return
              const [options, page] = yield* Effect.all([
                source.readCache.readEffect(
                  workSourceCacheKey(source, mode, 'options'),
                  forgeWorkOptionsSchema,
                ),
                mode === 'issues'
                  ? source.readCache.readEffect(
                      workSourceCacheKey(source, mode, 'list', search, state, jiraFilters),
                      cachedWorkIssuePageSchema,
                    )
                  : source.readCache.readEffect(
                      workSourceCacheKey(source, mode, 'list', search, state, jiraFilters),
                      cachedWorkPipelinePageSchema,
                    ),
              ])
              if (
                !liveSources.has(source.key) &&
                !pagesRef.current[source.key]?.items.length &&
                (options || page)
              )
                update(source, {
                  ...page?.value,
                  items: page?.value.items ?? [],
                  error: pagesRef.current[source.key]?.error ?? page?.value.refreshError,
                  options: options?.value,
                  optionsMode: mode,
                  // Disk entries have no in-memory fetch time and must refresh on the next poll.
                  stale: true,
                  query: options?.value.issueSearch ? search : undefined,
                })
            }).pipe(
              Effect.catch(() =>
                Effect.sync(
                  () =>
                    !liveSources.has(source.key) &&
                    !pagesRef.current[source.key] &&
                    update(source, {
                      items: [],
                      error: 'Saved results could not be read from this device.',
                    }),
                ),
              ),
            ),
          { concurrency: 3, discard: true },
        ),
      ),
    )
    let force = forceNext.current
    forceNext.current = false
    const shouldShowBusy = (refresh: boolean) =>
      sources.some((source) => source.reader.connected) &&
      (refresh || !sources.some((source) => !!pagesRef.current[source.key]))
    setBusy(shouldShowBusy(force))
    void commands.run(hydrated)
    const load = Effect.gen(function* () {
      if (document.visibilityState !== 'visible') return
      const refresh = force
      force = false
      setBusy(shouldShowBusy(refresh))
      yield* Effect.forEach(
        sources.filter((source) => source.reader.connected),
        (source) =>
          Effect.gen(function* () {
            const previous = pagesRef.current[source.key]
            const page = yield* loadWorkSourcePage(
              source,
              mode,
              search,
              state,
              refresh,
              previous,
              jiraFilters,
              (page) => {
                liveSources.add(source.key)
                update(source, page)
              },
            )
            liveSources.add(source.key)
            update(source, page)
            yield* Effect.gen(function* () {
              if (
                page.options &&
                (JSON.stringify(page.options) !== JSON.stringify(previous?.options) ||
                  previous?.error)
              )
                yield* source.readCache.writeEffect(
                  workSourceCacheKey(source, mode, 'options'),
                  page.options,
                )
              if (
                previous?.error ||
                JSON.stringify(workPageCacheValue(page)) !==
                  JSON.stringify(previous && workPageCacheValue(previous))
              )
                yield* source.readCache.writeEffect(
                  workSourceCacheKey(source, mode, 'list', search, state, jiraFilters),
                  workPageCacheValue(page),
                )
            }).pipe(
              Effect.catch(() =>
                Effect.sync(() =>
                  update(source, {
                    ...page,
                    error: 'Results loaded, but could not be saved for offline use.',
                  }),
                ),
              ),
            )
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() =>
                update(source, {
                  ...(pagesRef.current[source.key] ?? { items: [] }),
                  stale: true,
                  optionsFetchedAt: undefined,
                  error: error.message,
                }),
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
    const polling = startPolling(semaphore.withPermits(1)(load), {
      interval: () =>
        sourceKind !== 'jira'
          ? 30_000
          : Object.values(pagesRef.current).some((page) => page.error || page.optionsError)
            ? 60_000
            : Object.values(pagesRef.current).some((page) => page.stale)
              ? 2_000
              : 30_000,
      onError: () => {},
    })
    const more = (key: string) =>
      Effect.gen(function* () {
        const previous = pagesRef.current[key]
        const source = sources.find((source) => source.key === key)
        if (!previous?.next || !source?.reader.connected) return
        setBusy(true)
        yield* Effect.gen(function* () {
          const reader = source.reader
          const read = jiraReader(reader.readCache, reader.scope, reader.requestEffect)
          const response = yield* guardedSourceRead<
            typeof forgeIssuePageSchema.Type | typeof forgePipelinePageSchema.Type,
            Error
          >(reader, (readGuard) =>
            mode === 'issues'
              ? read(
                  '/api/scm/work/issues/list',
                  {
                    ...reader.input,
                    ...readGuard,
                    state,
                    ...(source.jira && jiraFilters ? { jiraFilters } : {}),
                    query: previous.query,
                    cursor: previous.next,
                  },
                  forgeIssuePageSchema,
                )
              : read(
                  '/api/scm/work/pipelines/list',
                  {
                    ...reader.input,
                    cursor: previous.next,
                    ...readGuard,
                  },
                  forgePipelinePageSchema,
                ),
          )
          if (current !== generation.current) return
          const page = {
            ...previous,
            ...appendWorkPage(previous, workPageForOrigin(response, source)),
            loadedPages: (previous.loadedPages ?? 1) + 1,
            error: previous.error || response.refreshError,
          }
          update(source, page)
          yield* source.readCache
            .writeEffect(
              workSourceCacheKey(source, mode, 'list', search, state, jiraFilters),
              workPageCacheValue(page),
            )
            .pipe(
              Effect.catch(() =>
                Effect.sync(() =>
                  update(source, {
                    ...page,
                    error: 'Results loaded, but could not be saved for offline use.',
                  }),
                ),
              ),
            )
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => update(source, { ...previous, error: error.message })),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              if (current === generation.current) setBusy(false)
            }),
          ),
        )
      })
    moreRef.current = (key) =>
      commands.run(semaphore.withPermitsIfAvailable(1)(more(key)).pipe(Effect.asVoid))
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      generation.current++
      moreRef.current = async () => {}
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
      void commands.stop()
    }
  }, [targetsVersion, unavailableKey, mode, revision, search, state, collection])
  const refresh = () => {
    forceNext.current = true
    setRevision((value) => value + 1)
  }
  const selectedPages = sources.flatMap((source) => {
    const page = stored[source.key]
    return page && page.source.scope === source.scope && lastCollection.current === collection
      ? [
          {
            ...page,
            source,
            reader: source.reader,
          },
        ]
      : []
  })
  const pages = [
    ...selectedPages,
    ...Object.values(stored)
      .filter(
        (page) =>
          unavailable.has(workRemoteKey(page.source)) && lastCollection.current === collection,
      )
      .map((page) => ({
        ...page,
        stale: true,
        source: { ...page.source, connected: false },
        reader: { ...page.reader, connected: false },
        error:
          'The original source reader is unavailable. Choose an explicit source to use another account.',
      })),
  ]
  return {
    sources: allSources,
    pages,
    busy,
    refresh,
    chooseReader: async (key: string) => {
      const source = allSources.find((source) => source.key === key)
      if (!source?.connected) return
      await Effect.runPromise(
        chooseSourceReader(source, `work:${mode}:${sourceKind}:${key}`, workRemoteKey(source)),
      )
      setStored((previous) =>
        Object.fromEntries(Object.entries(previous).filter(([entryKey]) => entryKey !== key)),
      )
    },
    more: (key: string) => moreRef.current(key),
  }
}
