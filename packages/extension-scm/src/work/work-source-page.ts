import { jiraReader } from '@dovo/studio-core/jira-reads'
import { Effect, Schema } from 'effect'
import {
  forgeIssuePageSchema,
  forgePipelinePageSchema,
  forgeWorkOptionsSchema,
  mutableStruct,
  jiraIssueFilterKey,
  hasJiraIssueFilters,
  type JiraIssueFilters,
  type ForgeIssue,
  type ForgePipeline,
  type ForgeWorkOptions,
} from '@dovo/protocol'
import { recheckSourceReader, sourceReadGuard } from '../connections/source-readers'
import type { WorkSource } from './work-sources'

export type WorkItemsPage = {
  items: Array<ForgeIssue | ForgePipeline>
  next?: string
  cachedAt?: string
  stale?: boolean
  refreshError?: string
}
export type WorkSourcePage = WorkItemsPage & {
  source: WorkSource
  reader: WorkSource
  loadedPages?: number
  liveFirstPage?: WorkItemsPage
  prefixCheckedAt?: number
  optionsMode?: 'issues' | 'pipelines'
  optionsFetchedAt?: number
  query?: string
  options?: ForgeWorkOptions
  error?: string
  optionsError?: string
}

export type WorkListSource = WorkSource & {
  reader: WorkSource & { readerIdentity?: string }
  destination?: string
}

/** Alternate computers provide reads, never the destination for actions or tasks. */
export function workPageForOrigin(page: WorkItemsPage, source: WorkListSource): WorkItemsPage {
  return source.reader.key === source.key
    ? page
    : {
        ...page,
        items: page.items.map((item) => ({ ...item, destination: source.destination })),
      }
}

const loadedPages = Schema.optional(
  Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  ),
)
export const cachedWorkIssuePageSchema = mutableStruct({
  ...forgeIssuePageSchema.fields,
  loadedPages,
})
export const cachedWorkPipelinePageSchema = mutableStruct({
  ...forgePipelinePageSchema.fields,
  loadedPages,
})

/** Keep runtime connections, request functions and in-memory options out of saved pages. */
export const workPageCacheValue = (page: WorkItemsPage & { loadedPages?: number }) => ({
  items: page.items,
  next: page.next,
  cachedAt: page.cachedAt,
  stale: page.stale,
  refreshError: page.refreshError,
  loadedPages: page.loadedPages,
})

export const workSourceCacheKey = (
  source: WorkSource,
  mode: string,
  kind: 'list' | 'options',
  query = '',
  state = 'all',
  jiraFilters?: JiraIssueFilters,
) =>
  JSON.stringify([
    'work',
    source.input,
    source.repository?.path,
    source.repository?.forge,
    source.jira,
    mode,
    kind,
    undefined,
    kind === 'list' ? state : undefined,
    kind === 'list' ? query || undefined : undefined,
    ...(kind === 'list' && source.jira && hasJiraIssueFilters(jiraFilters)
      ? [jiraIssueFilterKey(jiraFilters)]
      : []),
  ])

export function reusableOptions<T>(
  page:
    | {
        reader: { scope: string }
        optionsMode?: string
        optionsFetchedAt?: number
        options?: T
      }
    | undefined,
  source: { scope: string },
  mode: string,
  refresh: boolean,
  now = Date.now(),
  maxAge = 60_000,
): T | undefined {
  return !refresh &&
    page &&
    page.reader.scope === source.scope &&
    page.optionsMode === mode &&
    page.optionsFetchedAt !== undefined &&
    now - page.optionsFetchedAt >= 0 &&
    now - page.optionsFetchedAt < maxAge
    ? page.options
    : undefined
}

export function sameWorkPageContent(
  left: WorkItemsPage | undefined,
  right: WorkItemsPage | undefined,
) {
  return (
    left !== undefined &&
    right !== undefined &&
    left.next === right.next &&
    left.cachedAt === right.cachedAt &&
    JSON.stringify(left.items) === JSON.stringify(right.items)
  )
}

export function appendWorkPage(previous: WorkItemsPage, incoming: WorkItemsPage): WorkItemsPage {
  return {
    ...incoming,
    // Freshness covers every loaded page, not just the latest request.
    cachedAt:
      previous.cachedAt && incoming.cachedAt
        ? previous.cachedAt < incoming.cachedAt
          ? previous.cachedAt
          : incoming.cachedAt
        : (previous.cachedAt ?? incoming.cachedAt),
    stale: previous.stale || incoming.stale,
    refreshError: previous.refreshError || incoming.refreshError,
    items: [
      ...new Map([...previous.items, ...incoming.items].map((item) => [item.id, item])).values(),
    ],
  }
}

/** Re-read the loaded depth, including an explicit refresh, with filters applied before paging. */
export function loadWorkSourcePage(
  source: WorkListSource,
  mode: 'issues' | 'pipelines',
  search: string,
  state: string,
  refresh: boolean,
  previous?: WorkSourcePage,
  jiraFilters?: JiraIssueFilters,
  onPage?: (page: Omit<WorkSourcePage, 'source' | 'reader'>) => void,
) {
  return Effect.gen(function* () {
    const reader = source.reader
    const request = jiraReader(reader.readCache, reader.scope, reader.requestEffect)
    const readGuard = yield* sourceReadGuard(reader)
    const jira = mode === 'issues' && !!source.jira
    const readOptions = request(
      '/api/scm/work/options',
      { ...reader.input, ...readGuard, area: mode, ...(jira ? { refresh } : {}) },
      forgeWorkOptionsSchema,
    )
    let options = reusableOptions(
      previous,
      reader,
      mode,
      refresh,
      Date.now(),
      jira ? 300_000 : 60_000,
    )
    const reusedOptions = options
    let prefetchedFirstPipeline:
      | { ok: true; value: typeof forgePipelinePageSchema.Type }
      | { ok: false; error: Error }
      | undefined
    if (!jira && !options) {
      if (mode === 'pipelines') {
        const [loadedOptions, loadedPage] = yield* Effect.all(
          [
            readOptions,
            request(
              '/api/scm/work/pipelines/list',
              { ...reader.input, ...readGuard, cursor: undefined, refresh },
              forgePipelinePageSchema,
            ).pipe(
              Effect.map((value) => ({ ok: true as const, value })),
              Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
            ),
          ],
          { concurrency: 2 },
        )
        options = loadedOptions
        prefetchedFirstPipeline = loadedPage
      } else options = yield* readOptions
    }
    const query =
      mode === 'issues' &&
      (jira || options?.issueSearch) &&
      search &&
      !`${source.name} ${source.runtimeName}`.toLowerCase().includes(search.toLowerCase())
        ? search
        : undefined
    const supported = jira || (mode === 'issues' ? options?.issues : options?.pipelines)
    const count = Math.max(1, previous?.loadedPages ?? 1)
    let response: WorkItemsPage = { items: [] }
    let loadedPages = 0
    let liveFirstPage: WorkItemsPage | undefined
    let retained = false
    if (supported)
      for (let number = 0; number < count; number++) {
        const next =
          mode === 'issues'
            ? yield* request(
                '/api/scm/work/issues/list',
                {
                  ...reader.input,
                  state,
                  ...readGuard,
                  query,
                  cursor: response.next,
                  refresh,
                  ...(source.jira && jiraFilters ? { jiraFilters } : {}),
                },
                forgeIssuePageSchema,
              )
            : number === 0 && prefetchedFirstPipeline
              ? prefetchedFirstPipeline.ok
                ? prefetchedFirstPipeline.value
                : yield* Effect.fail(prefetchedFirstPipeline.error)
              : yield* request(
                  '/api/scm/work/pipelines/list',
                  { ...reader.input, ...readGuard, cursor: response.next, refresh },
                  forgePipelinePageSchema,
                )
        if (number === 0) {
          liveFirstPage = next
          const sameFirstPage =
            previous?.liveFirstPage === next ||
            (previous?.liveFirstPage !== undefined &&
              JSON.stringify(previous.liveFirstPage) === JSON.stringify(next))
          // Runtime SWR returns the cached payload with stale:true while refreshing in the
          // background. Keep already-fresh rows and actions enabled until the follow-up poll lands.
          const cleanSwrRevalidation =
            !refresh &&
            !!next.stale &&
            !next.refreshError &&
            previous !== undefined &&
            previous.reader.scope === reader.scope &&
            !previous.stale &&
            !previous.error &&
            sameWorkPageContent(previous.liveFirstPage, next)
          if (
            cleanSwrRevalidation ||
            (!refresh &&
              !next.stale &&
              !next.refreshError &&
              sameFirstPage &&
              previous.reader.scope === reader.scope &&
              !previous.stale &&
              !previous.error &&
              Date.now() - (previous.prefixCheckedAt ?? 0) < 120_000)
          ) {
            response = previous
            loadedPages = previous.loadedPages ?? 1
            retained = true
            break
          }
        }
        response = appendWorkPage(response, workPageForOrigin(next, source))
        loadedPages++
        if (!response.next) break
      }
    const content = {
      ...response,
      liveFirstPage,
      prefixCheckedAt: retained ? previous?.prefixCheckedAt : Date.now(),
      loadedPages: Math.max(1, loadedPages),
      query,
      error: response.refreshError,
    }
    let optionsError: string | undefined
    if (jira && !options) {
      onPage?.(content)
      yield* readOptions.pipe(
        Effect.tap((value) =>
          Effect.sync(() => {
            options = value
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            optionsError = error.message
          }),
        ),
      )
    }
    return {
      ...content,
      options:
        options &&
        (reader.key === source.key ? options : { ...options, destination: source.destination }),
      optionsMode: mode,
      optionsFetchedAt: options
        ? reusedOptions
          ? previous?.optionsFetchedAt
          : Date.now()
        : undefined,
      optionsError,
    }
  }).pipe(Effect.tapError((error) => recheckSourceReader(source.reader, error)))
}
