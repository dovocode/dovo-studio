import { Effect, Semaphore } from 'effect'
import { clientTaskScope, startPolling } from '@dovo/client-runtime'
import { useApplicationState } from '../../runtime/state/application-state'
import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import {
  jiraIssueFilterKey,
  type JiraIssueFilters,
  forgeWorkOptionsSchema,
  forgeIssuePageSchema,
  forgePipelinePageSchema,
  type ForgeIssue,
  type ForgePipeline,
  type ForgeWorkOptions,
} from '@dovo/protocol'
import { verifiedSourceRead, useSourceIdentities } from '../source-reader'
import * as runtimeProvider from '../../runtime/connection/provider'
import {
  sameArrayBy,
  sameWorkOverview,
  useSelectedRuntime,
} from '../../runtime/connection/selector'
import {
  workSources,
  workSourceIdentity,
  workSourceContentIdentity,
  workSourceInput,
  type WorkSource,
  retainWorkPages,
} from './work-sources'
import { useNavigation } from '../../shell/navigation'
import { workCacheKey } from './work-cache'
import { refreshFirstPage, shouldSweepWorkPages } from './collection-pages'
export type WorkPage = {
  source: WorkSource
  options?: ForgeWorkOptions
  items: Array<ForgeIssue | ForgePipeline>
  next?: string
  stale: boolean
  searched?: boolean
  error?: string
  optionsError?: string
  firstPageIds?: string[]
  paginated?: boolean
  loadedPages?: number
  optionsFetchedAt?: number
  liveFirstPage?: typeof forgeIssuePageSchema.Type | typeof forgePipelinePageSchema.Type
}
export function useWorkCollection(
  mode: 'issues' | 'pipelines',
  repositoryKey: string,
  state: string,
  query = '',
  jiraFilters?: JiraIssueFilters,
  commitSha?: string,
) {
  const {
    overviews,
    readRuntimeEffect: readRuntime,
    cacheForRuntime,
  } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      overviews: runtime.overviews,
      readRuntimeEffect: runtime.readRuntimeEffect,
      cacheForRuntime: runtime.cacheForRuntime,
    }),
    (a, b) =>
      a.readRuntimeEffect === b.readRuntimeEffect &&
      a.cacheForRuntime === b.cacheForRuntime &&
      sameArrayBy(a.overviews, b.overviews, sameWorkOverview),
  )
  const { focused } = useNavigation()
  const allSources = workSources(overviews, mode).filter(
    (entry) => !repositoryKey || entry.key === repositoryKey,
  )
  const sources = useSourceIdentities(
    allSources,
    workSourceContentIdentity,
    workSourceInput,
    focused,
  )
  const sha = mode === 'pipelines' ? commitSha?.toLowerCase() : undefined
  const filterKey = JSON.stringify(jiraIssueFilterKey(jiraFilters))
  const identity = workSourceIdentity(sources)
  const sourcesRef = useRef(sources)
  sourcesRef.current = sources
  const [pages, setPages, pageRef] = useApplicationState<Record<string, WorkPage>>({})
  const generation = useRef(0)
  const hydrationTasks = useRef<ReturnType<typeof clientTaskScope> | undefined>(undefined)
  const moreRef = useRef<(key: string) => Promise<void>>(async () => {})
  const forceNext = useRef(false)
  const fullSweepAt = useRef(new Map<string, number>())
  const [busy, setBusy] = useApplicationState(false)
  const [revision, setRevision] = useApplicationState(0)
  const lastQuery = useRef('')
  const update = (key: string, page: WorkPage) =>
    setPages((previous) => ({ ...previous, [key]: page }))
  const load = (
    source: WorkSource,
    current: number,
    cursor?: string,
    force = false,
    hydrate = false,
    base?: WorkPage,
    publish = true,
    knownOptions?: ForgeWorkOptions,
  ) =>
    Effect.gen(function* () {
      const read: typeof readRuntime = (profile, path, input, schema, method) =>
        verifiedSourceRead(
          (path, input, schema, method) => readRuntime(profile, path, input, schema, method),
          workSourceContentIdentity(source),
          workSourceInput(source),
          undefined,
          cacheForRuntime(source.profile),
        )(path, input, schema, method)
      const cache = cacheForRuntime(source.profile)
      const optionsKey = workCacheKey(
        source.kind === 'jira' ? source.jiraSource : source.repository,
        mode,
        'options',
      )
      const pageKey = workCacheKey(
        source.kind === 'jira' ? source.jiraSource : source.repository,
        mode,
        'list',
        {
          state,
          cursor,
          sha,
          query,
          jiraFilters: source.kind === 'jira' ? jiraFilters : undefined,
        },
      )
      let page: WorkPage = base ??
        pageRef.current[source.key] ?? {
          source,
          items: [],
          stale: true,
        }
      let liveFinished = false
      let liveLoaded = false
      const hydration = Effect.gen(function* () {
        if (hydrate && !cursor) {
          const [options, cached] = yield* Effect.all([
            cache.readEffect(optionsKey, forgeWorkOptionsSchema),
            mode === 'issues'
              ? cache.readEffect(pageKey, forgeIssuePageSchema)
              : cache.readEffect(pageKey, forgePipelinePageSchema),
          ])
          // Offline searches can still filter the saved first page when this query has
          // never been requested before; distinguish it from server-filtered results.
          const saved =
            cached ??
            (mode === 'issues' && query
              ? yield* cache.readEffect(
                  workCacheKey(
                    source.kind === 'jira' ? source.jiraSource : source.repository,
                    mode,
                    'list',
                    {
                      state,
                      jiraFilters: source.kind === 'jira' ? jiraFilters : undefined,
                    },
                  ),
                  forgeIssuePageSchema,
                )
              : undefined)
          if (generation.current !== current || liveLoaded) return
          page = {
            ...page,
            source,
            options: options?.value ?? page.options,
            items: page.items.length ? page.items : (saved?.value.items ?? []),
            next: page.items.length ? page.next : saved?.value.next,
            searched: page.items.length
              ? page.searched
              : !!cached && !!query && !!options?.value.issueSearch,
            stale: page.items.length ? page.stale : true,
            error: page.error,
          }
          if (publish) update(source.key, page)
        }
      }).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            if (generation.current !== current || liveFinished) return
            page = {
              ...page,
              error: 'Saved work could not be read from this device.',
            }
            if (publish && generation.current === current) update(source.key, page)
          }),
        ),
      )
      if (hydrate && !cursor) void hydrationTasks.current?.run(hydration)
      if (
        !source.connected ||
        generation.current !== current ||
        !focused ||
        AppState.currentState !== 'active'
      )
        return
      return yield* Effect.gen(function* () {
        const jira = source.kind === 'jira' && mode === 'issues'
        const readOptions = read(
          source.profile,
          '/api/scm/work/options',
          { ...workSourceInput(source), area: mode, ...(jira ? { refresh: force } : {}) },
          forgeWorkOptionsSchema,
        )
        const reuseOptions =
          !force &&
          !page.optionsError &&
          Date.now() - (page.optionsFetchedAt ?? 0) < (jira ? 300_000 : 60_000)
            ? page.options
            : undefined
        const readPipelines = () =>
          read(
            source.profile,
            '/api/scm/work/pipelines/list',
            {
              ...workSourceInput(source),
              sha,
              cursor,
              refresh: force,
            },
            forgePipelinePageSchema,
          )
        let options = knownOptions ?? reuseOptions
        let prefetchedPipelines:
          | { ok: true; value: typeof forgePipelinePageSchema.Type }
          | { ok: false; error: Error }
          | undefined
        if (!jira && !options) {
          if (mode === 'pipelines' && !cursor) {
            const [loadedOptions, loadedPipelines] = yield* Effect.all(
              [
                readOptions,
                readPipelines().pipe(
                  Effect.map((value) => ({ ok: true as const, value })),
                  Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
                ),
              ],
              { concurrency: 2 },
            )
            options = loadedOptions
            prefetchedPipelines = loadedPipelines
          } else options = yield* readOptions
        }
        let optionsFetchedAt =
          knownOptions || reuseOptions ? page.optionsFetchedAt : options ? Date.now() : undefined
        if (generation.current !== current) return
        if (!jira && !(mode === 'issues' ? options?.issues : options?.pipelines)) {
          const empty: WorkPage = {
            source,
            options,
            items: [],
            stale: false,
          }
          liveFinished = true
          liveLoaded = true
          if (publish) update(source.key, empty)
          if (options) yield* cache.writeEffect(optionsKey, options)
          return empty
        }
        const sourceState =
          state === 'all'
            ? 'all'
            : jira || options?.provider === 'jira'
              ? state
              : options?.issueStates.find((value) => value.toLowerCase() === state.toLowerCase())
        if (mode === 'issues' && !sourceState) {
          const empty: WorkPage = {
            source,
            options,
            items: [],
            stale: false,
          }
          liveFinished = true
          liveLoaded = true
          if (publish) update(source.key, empty)
          return empty
        }
        const data =
          mode === 'issues'
            ? yield* read(
                source.profile,
                '/api/scm/work/issues/list',
                {
                  ...workSourceInput(source),
                  state: sourceState,
                  ...(source.kind === 'jira' ? { jiraFilters } : {}),
                  ...((jira || options?.issueSearch) && query
                    ? {
                        query,
                      }
                    : {}),
                  cursor,
                  refresh: force,
                },
                forgeIssuePageSchema,
              )
            : prefetchedPipelines
              ? prefetchedPipelines.ok
                ? prefetchedPipelines.value
                : yield* Effect.fail(prefetchedPipelines.error)
              : yield* readPipelines()
        if (generation.current !== current) return
        liveFinished = true
        liveLoaded = true
        const unchanged = !cursor && !force && page.liveFirstPage === data && !page.error
        const cleanSwrRevalidation =
          !cursor &&
          !force &&
          !!data.stale &&
          !data.refreshError &&
          !page.stale &&
          !page.error &&
          page.liveFirstPage !== undefined &&
          page.liveFirstPage.next === data.next &&
          page.liveFirstPage.cachedAt === data.cachedAt &&
          JSON.stringify(page.liveFirstPage.items) === JSON.stringify(data.items)
        const retaining = !cursor && !force && page.paginated && page.firstPageIds && data.next
        const next: WorkPage = {
          source,
          options,
          optionsFetchedAt,
          liveFirstPage: cursor ? page.liveFirstPage : data,
          items:
            unchanged || cleanSwrRevalidation
              ? page.items
              : cursor
                ? [
                    ...new Map(
                      [...page.items, ...data.items].map((item) => [item.id, item]),
                    ).values(),
                  ]
                : retaining
                  ? refreshFirstPage(
                      page.items,
                      page.firstPageIds ?? [],
                      data.items,
                      (item) => item.id,
                    )
                  : data.items,
          searched: mode === 'issues' && !!query && !!(jira || options?.issueSearch),
          firstPageIds: cursor ? page.firstPageIds : data.items.map((item) => item.id),
          paginated: !!cursor || !!retaining,
          loadedPages: cursor
            ? (page.loadedPages ?? 1) + 1
            : retaining
              ? (page.loadedPages ?? 2)
              : 1,
          next: retaining ? page.next : data.next,
          stale: cleanSwrRevalidation
            ? false
            : !!data.stale ||
              !!data.refreshError ||
              (!!retaining && !unchanged) ||
              (!!cursor && page.stale),
          error: data.refreshError || (cursor ? page.error : undefined),
        }
        if (publish) update(source.key, next)
        let cacheError = false
        yield* Effect.all(
          [
            ...(options && (!jira || options !== page.options || page.error)
              ? [cache.writeEffect(optionsKey, options)]
              : []),
            ...(!unchanged ? [cache.writeEffect(pageKey, data)] : []),
          ],
          { concurrency: 2 },
        ).pipe(
          Effect.catch(() =>
            Effect.sync(() => {
              cacheError = true
              if (publish && generation.current === current)
                update(source.key, {
                  ...next,
                  error: 'Work loaded, but could not be saved for offline use.',
                })
            }),
          ),
        )
        if (jira && !options) {
          yield* readOptions.pipe(
            Effect.tap((value) =>
              Effect.sync(() => {
                options = value
                optionsFetchedAt = Date.now()
              }),
            ),
            Effect.flatMap((value) =>
              value !== page.options || page.error
                ? cache.writeEffect(optionsKey, value)
                : Effect.void,
            ),
            Effect.catch((error) =>
              Effect.sync(() => {
                next.optionsError = error.message
              }),
            ),
          )
          if (generation.current !== current) return
          next.options = next.optionsError ? undefined : options
          next.optionsFetchedAt = optionsFetchedAt
          if (publish)
            update(source.key, {
              ...next,
              ...(cacheError
                ? { error: 'Work loaded, but could not be saved for offline use.' }
                : {}),
            })
        }
        return cacheError
          ? { ...next, error: 'Work loaded, but could not be saved for offline use.' }
          : next
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            liveFinished = true
            const failed = { ...page, source, stale: true, error: error.message }
            page = failed
            if (publish && generation.current === current) update(source.key, failed)
            return failed
          }),
        ),
      )
    })
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    const current = ++generation.current
    const queryKey = JSON.stringify([state, mode, query, filterKey, sha])
    const sweepKeys = new Set(
      sourcesRef.current.map((source) =>
        JSON.stringify([workSourceContentIdentity(source), mode, state, query, filterKey, sha]),
      ),
    )
    for (const key of fullSweepAt.current.keys())
      if (!sweepKeys.has(key)) fullSweepAt.current.delete(key)
    setPages(
      lastQuery.current !== queryKey
        ? {}
        : Object.fromEntries(
            retainWorkPages(Object.values(pageRef.current), sourcesRef.current).map((page) => [
              page.source.key,
              page,
            ]),
          ),
    )
    lastQuery.current = queryKey
    let force = forceNext.current
    forceNext.current = false
    const commands = clientTaskScope()
    hydrationTasks.current = commands
    const semaphore = Effect.runSync(Semaphore.make(1))
    let hydrate = true
    const done = Effect.sync(() => {
      if (generation.current === current) setBusy(false)
    })
    const poll = Effect.gen(function* () {
      const shouldHydrate = hydrate
      hydrate = false
      if (!shouldHydrate && (!focused || AppState.currentState !== 'active')) return
      const refresh = force && focused && AppState.currentState === 'active'
      if (refresh) force = false
      const connected = sourcesRef.current.some((source) => source.connected)
      const hasPage = sourcesRef.current.some((source) => !!pageRef.current[source.key])
      setBusy(focused && AppState.currentState === 'active' && connected && (refresh || !hasPage))
      yield* Effect.forEach(
        sourcesRef.current,
        (source) =>
          Effect.gen(function* () {
            const sweepKey = JSON.stringify([
              workSourceContentIdentity(source),
              mode,
              state,
              query,
              filterKey,
              sha,
            ])
            const lastSweep = fullSweepAt.current.get(sweepKey) ?? Date.now()
            if (!fullSweepAt.current.has(sweepKey)) fullSweepAt.current.set(sweepKey, lastSweep)
            const previous = pageRef.current[source.key]
            if (
              source.kind === 'jira' &&
              mode === 'issues' &&
              (previous?.loadedPages ?? 1) > 1 &&
              source.connected &&
              focused &&
              AppState.currentState === 'active'
            ) {
              const sweep =
                refresh || shouldSweepWorkPages(previous?.loadedPages, lastSweep, Date.now())
              const initial = yield* loadRef.current(
                source,
                current,
                undefined,
                refresh,
                shouldHydrate,
                undefined,
                false,
              )
              if (!initial || generation.current !== current) return
              let staged: WorkPage = initial
              const first = staged.liveFirstPage
              if (
                !staged.error &&
                first &&
                (sweep || first !== previous?.liveFirstPage || previous?.error)
              ) {
                // Rebuild from page one before publishing a changed boundary.
                staged = {
                  ...staged,
                  items: first.items,
                  next: first.next,
                  loadedPages: 1,
                  paginated: false,
                  stale: !!first.stale || !!first.refreshError,
                }
                for (
                  let number = 1;
                  staged.next && !staged.error && number < (previous?.loadedPages ?? 1);
                  number++
                ) {
                  const next: WorkPage | undefined = yield* loadRef.current(
                    source,
                    current,
                    staged.next,
                    refresh,
                    false,
                    staged,
                    false,
                    staged.options,
                  )
                  if (!next) return
                  staged = next
                }
                if (!staged.error && !staged.stale) fullSweepAt.current.set(sweepKey, Date.now())
              }
              if (generation.current !== current) return
              update(
                source.key,
                staged.error && previous
                  ? { ...previous, stale: true, error: staged.error }
                  : staged,
              )
              return
            }
            if (
              refresh ||
              !source.connected ||
              !focused ||
              AppState.currentState !== 'active' ||
              !shouldSweepWorkPages(previous?.loadedPages, lastSweep, Date.now())
            ) {
              yield* loadRef.current(source, current, undefined, refresh, shouldHydrate)
              return
            }
            let staged = yield* loadRef.current(
              source,
              current,
              undefined,
              true,
              false,
              undefined,
              false,
            )
            for (
              let number = 1;
              staged?.next && !staged.error && number < (previous?.loadedPages ?? 1);
              number++
            )
              staged = yield* loadRef.current(
                source,
                current,
                staged.next,
                false,
                false,
                staged,
                false,
                staged.options,
              )
            if (generation.current !== current || !staged) return
            if (staged.error) {
              if (previous) update(source.key, { ...previous, stale: true, error: staged.error })
              return
            }
            update(source.key, staged)
            if (!staged.stale) fullSweepAt.current.set(sweepKey, Date.now())
          }),
        { concurrency: 3, discard: true },
      )
    }).pipe(Effect.ensuring(done))
    const polling = startPolling(semaphore.withPermits(1)(poll), {
      interval: () => {
        const activePages = Object.values(pageRef.current).filter((page) => page.source.connected)
        if (activePages.some((page) => page.error || page.optionsError)) return 60_000
        if (activePages.some((page) => page.stale || page.liveFirstPage?.stale)) return 2_000
        return 30_000
      },
      onError: () => {},
    })
    moreRef.current = (key) =>
      commands.run(
        semaphore
          .withPermitsIfAvailable(1)(
            Effect.gen(function* () {
              const page = pageRef.current[key]
              if (!page || !page.source.connected || !focused || AppState.currentState !== 'active')
                return
              if (page.error || page.optionsError) {
                forceNext.current = true
                setRevision((value) => value + 1)
                return
              }
              if (!page.next) return
              setBusy(true)
              const loaded = yield* loadRef
                .current(page.source, current, page.next)
                .pipe(Effect.ensuring(done))
              if (loaded && !loaded.error)
                fullSweepAt.current.set(
                  JSON.stringify([
                    workSourceContentIdentity(page.source),
                    mode,
                    state,
                    query,
                    filterKey,
                    sha,
                  ]),
                  Date.now(),
                )
            }),
          )
          .pipe(Effect.asVoid),
      )
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') polling.refresh()
    })
    return () => {
      generation.current++
      hydrationTasks.current = undefined
      moreRef.current = async () => {}
      subscription.remove()
      void polling.stop()
      void commands.stop()
    }
  }, [identity, state, mode, query, filterKey, sha, revision, focused])
  const refresh = () => {
    forceNext.current = true
    setRevision((value) => value + 1)
  }
  return {
    pages:
      lastQuery.current === JSON.stringify([state, mode, query, filterKey, sha])
        ? retainWorkPages(Object.values(pages), sources)
        : [],
    sources,
    busy,
    refresh,
    more: (key: string) => moreRef.current(key),
  }
}
