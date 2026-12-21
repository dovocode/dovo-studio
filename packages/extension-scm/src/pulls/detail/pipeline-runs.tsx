import { useVerifiedRead } from '../../connections/verified-read'
import { jiraPromiseReader } from '@dovo/studio-core/jira-reads'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useEffect, useRef } from 'react'
import { Effect, Schema } from 'effect'
import { ChevronRight, ExternalLink, RefreshCw } from 'lucide-react'
import {
  forgePipelinePageSchema,
  startPolling,
  forgeWorkOptionsSchema,
  type ForgePipeline,
  formatDateTime,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { mutableStruct, pipelineSignal } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { PipelineState } from '../../work/pipeline-state'
import { WorkContent } from '../../work/content'
import { createPullStateCache, useRetainedPullState, usePullStateKey } from '../retained-state'
const selectedRunCache = createPullStateCache<Pick<ForgePipeline, 'id' | 'url'> | null>(30)
const savedRunsSchema = mutableStruct({
  ...forgePipelinePageSchema.fields,
  loadedPages: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
    ),
  ),
})
const MAX_RETAINED_PR_RUNS = 48
const retainedPrRuns = new WeakMap<
  object,
  Map<string, { items: ForgePipeline[]; next?: string; loadedPages: number }>
>()
function rememberPrRuns(
  owner: object | null | undefined,
  key: string,
  entry: { items: ForgePipeline[]; next?: string; loadedPages: number },
) {
  if (!owner) return
  let map = retainedPrRuns.get(owner)
  if (!map) {
    map = new Map()
    retainedPrRuns.set(owner, map)
  }
  map.delete(key)
  map.set(key, entry)
  while (map.size > MAX_RETAINED_PR_RUNS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}
export function usePullPipelineRuns({
  repositoryId,
  sha,
  active = true,
}: {
  repositoryId: string
  sha: string
  active?: boolean
}) {
  const selectWorkspace = useCallback(
    (store: Parameters<Parameters<typeof useSelectedWorkspace>[0]>[0]) => ({
      connected: store.connected,
      request: store.request,
      readCache: store.readCache,
      repository: store.workspace.repositories.find((repo) => repo.id === repositoryId),
    }),
    [repositoryId],
  )
  const { connected, request, readCache, repository } = useSelectedWorkspace(selectWorkspace)
  const readRequest = useVerifiedRead({ repositoryId })
  const ownerKey = usePullStateKey(repositoryId, 0)
  const cacheKey = JSON.stringify([
    'pull-pipelines',
    ownerKey,
    repositoryId,
    repository?.path,
    repository?.forge,
    sha,
  ])
  const prRunsIdentity = JSON.stringify(['pull-pipelines', ownerKey, repositoryId])
  const initialSaved =
    (readCache ? retainedPrRuns.get(readCache)?.get(cacheKey) : undefined) ??
    (readCache ? retainedPrRuns.get(readCache)?.get(prRunsIdentity) : undefined)
  const [runs, setRuns] = useApplicationState<ForgePipeline[]>(() => initialSaved?.items ?? [])
  const [next, setNext] = useApplicationState<string | undefined>(() => initialSaved?.next)
  const [selected, setSelected] = useRetainedPullState(selectedRunCache, cacheKey, null)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [notice, setNotice] = useApplicationState('')
  const [fresh, setFresh, freshRef] = useApplicationState(false)
  const generation = useRef(0)
  const pending = useRef(false)
  const swrPending = useRef(false)
  const stored = useRef<ForgePipeline[]>(initialSaved?.items ?? [])
  const lastSignature = useRef('')
  const depth = useRef(initialSaved?.loadedPages ?? 1)
  const hydrated = useRef<Promise<void>>(Promise.resolve())
  const mountedRunsRef = useRef({ cacheKey, prRunsIdentity, readCache })
  const optionsKey = JSON.stringify([ownerKey, repositoryId, repository?.path, repository?.forge])
  const capabilities = useRef<{ key: string; value: typeof forgeWorkOptionsSchema.Type } | null>(
    null,
  )
  const load = useCallback(
    async (cursor?: string, refresh = false) => {
      if (
        !active ||
        !connected ||
        document.visibilityState !== 'visible' ||
        pending.current ||
        !sha
      )
        return
      pending.current = true
      const current = generation.current
      const showBusy = refresh || !!cursor || stored.current.length === 0
      if (showBusy) setBusy(true)
      if (refresh || !!cursor) setError('')
      try {
        const read = jiraPromiseReader(readCache ?? request, ownerKey, (path, input, schema) =>
          readRequest(path, (input ?? {}) as Record<string, unknown>, schema),
        )
        const needsOptions = refresh || capabilities.current?.key !== optionsKey
        const readPage = (pageCursor?: string) =>
          read(
            '/api/scm/work/pipelines/list',
            {
              repositoryId,
              sha,
              cursor: pageCursor,
              refresh,
            },
            forgePipelinePageSchema,
          )
        let options: typeof forgeWorkOptionsSchema.Type
        let prefetchedPage:
          | { ok: true; value: typeof forgePipelinePageSchema.Type }
          | { ok: false; error: unknown }
          | undefined
        if (needsOptions && !cursor) {
          const [loadedOptions, loadedPage] = await Promise.all([
            read(
              '/api/scm/work/options',
              { repositoryId, area: 'pipelines', refresh },
              forgeWorkOptionsSchema,
            ),
            readPage(undefined).then(
              (value) => ({ ok: true as const, value }),
              (error: unknown) => ({ ok: false as const, error }),
            ),
          ])
          options = loadedOptions
          prefetchedPage = loadedPage
        } else {
          options = needsOptions
            ? await read(
                '/api/scm/work/options',
                { repositoryId, area: 'pipelines', refresh },
                forgeWorkOptionsSchema,
              )
            : capabilities.current!.value
        }
        if (current !== generation.current) return
        capabilities.current = { key: optionsKey, value: options }
        setNotice(options.pipelineNotice ?? '')
        if (!options.pipelines) {
          stored.current = []
          setRuns([])
          setNext(undefined)
          setNotice(
            options.pipelineNotice ||
              'This provider does not expose pipeline runs. Open a check below to view its logs.',
          )
          return
        }
        let page = prefetchedPage
          ? prefetchedPage.ok
            ? prefetchedPage.value
            : (() => {
                throw prefetchedPage.error
              })()
          : await readPage(cursor)
        if (current !== generation.current) return
        const matches = page.items.filter((run) => run.sha.toLowerCase() === sha.toLowerCase())
        let pages = 1
        // Poll all pages the viewer has opened. Replacing the list with page one on every
        // tick makes older runs disappear while someone is choosing one to inspect.
        while (!cursor && page.next && pages < depth.current) {
          const nextPage = await readPage(page.next)
          if (current !== generation.current) return
          matches.push(
            ...nextPage.items.filter((run) => run.sha.toLowerCase() === sha.toLowerCase()),
          )
          page = {
            ...nextPage,
            stale: page.stale || nextPage.stale,
            refreshError: page.refreshError ?? nextPage.refreshError,
          }
          pages++
        }
        const items = [
          ...new Map(
            [...(cursor ? stored.current : []), ...matches].map((run) => [run.id, run]),
          ).values(),
        ]
        const nextDepth = cursor ? Math.min(500, depth.current + 1) : pages
        swrPending.current = !!page.stale && !page.refreshError
        const keepFresh =
          !refresh &&
          !cursor &&
          !!page.stale &&
          !page.refreshError &&
          freshRef.current &&
          JSON.stringify(stored.current) === JSON.stringify(items)
        const nextFresh = keepFresh || (!page.stale && !page.refreshError)
        const nextError = page.refreshError ?? ''
        const signature = JSON.stringify({
          items,
          next: page.next,
          fresh: nextFresh,
          error: nextError,
          loadedPages: nextDepth,
        })
        const changed = signature !== lastSignature.current
        stored.current = items
        depth.current = nextDepth
        rememberPrRuns(readCache, cacheKey, { items, next: page.next, loadedPages: nextDepth })
        rememberPrRuns(readCache, prRunsIdentity, {
          items,
          next: page.next,
          loadedPages: nextDepth,
        })
        if (changed) {
          lastSignature.current = signature
          setRuns(items)
          setNext(page.next)
          setFresh(nextFresh)
          setError(nextError)
          try {
            await readCache?.write(cacheKey, {
              ...page,
              items,
              loadedPages: depth.current,
            })
          } catch {
            if (current === generation.current)
              setError('Runs loaded, but could not be saved for offline use.')
          }
        }
      } catch (cause) {
        swrPending.current = false
        if (current === generation.current) {
          setFresh(false)
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      } finally {
        if (current === generation.current) {
          pending.current = false
          setBusy(false)
        }
      }
    },
    [active, connected, readRequest, repositoryId, sha, readCache, cacheKey, optionsKey],
  )
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    const current = ++generation.current
    const prev = mountedRunsRef.current
    const samePr = prev.prRunsIdentity === prRunsIdentity && prev.readCache === readCache
    mountedRunsRef.current = { cacheKey, prRunsIdentity, readCache }
    pending.current = false
    swrPending.current = false
    setBusy(false)
    const retained =
      (readCache ? retainedPrRuns.get(readCache)?.get(cacheKey) : undefined) ??
      (samePr && stored.current.length
        ? { items: stored.current, next, loadedPages: depth.current }
        : readCache
          ? retainedPrRuns.get(readCache)?.get(prRunsIdentity)
          : undefined)
    stored.current = retained?.items ?? []
    lastSignature.current = ''
    depth.current = retained?.loadedPages ?? 1
    setRuns(retained?.items ?? [])
    setNext(retained?.next)
    setError('')
    setNotice('')
    setFresh(false)
    hydrated.current = (async () => {
      try {
        const cached = await readCache?.read(cacheKey, savedRunsSchema)
        if (current !== generation.current) return
        if (cached) {
          stored.current = cached.value.items
          depth.current = cached.value.loadedPages ?? 1
          setRuns(cached.value.items)
          setNext(cached.value.next)
        }
      } catch {
        if (current === generation.current) setError('Saved pipeline runs could not be read.')
      }
    })()
    return () => {
      generation.current++
    }
  }, [cacheKey, prRunsIdentity, readCache])
  useEffect(() => {
    if (!active || !connected) return
    const polling = startPolling(
      Effect.promise(() => hydrated.current).pipe(
        Effect.andThen(Effect.promise(() => loadRef.current())),
      ),
      {
        interval: () =>
          swrPending.current
            ? 2_000
            : stored.current.some((run) => pipelineSignal(run.status).phase === 'active')
              ? 10_000
              : 30_000,
        enabled: () => document.visibilityState === 'visible',
        onError: () => {},
      },
    )
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      void polling.stop()
      document.removeEventListener('visibilitychange', polling.refresh)
    }
  }, [active, connected, cacheKey, readCache])
  return {
    selected,
    setSelected,
    repositoryId,
    repository,
    connected,
    request,
    runs,
    fresh,
    next,
    busy,
    error,
    notice,
    load,
  }
}

export function PullPipelineRuns(props: { repositoryId: string; sha: string; active?: boolean }) {
  const state = usePullPipelineRuns(props)
  return <PullPipelineRunsContent state={state} sha={props.sha} active={props.active} />
}

export function PullPipelineRunsContent({
  state,
  sha,
  active = true,
}: {
  state: ReturnType<typeof usePullPipelineRuns>
  sha: string
  active?: boolean
}) {
  const {
    selected,
    setSelected,
    repositoryId,
    repository,
    connected,
    request,
    runs,
    next,
    busy,
    error,
    notice,
    load,
  } = state
  if (selected)
    return (
      <div className="mb-4 min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
        <WorkContent
          key={selected.id}
          repositoryId={repositoryId}
          repositoryName={repository?.name ?? 'Project'}
          branch={repository?.branch ?? ''}
          collectionHeader={null}
          mode="pipelines"
          preview
          initialSelected={selected.id}
          initialSourceURL={selected.url}
          connected={connected}
          active={active}
          request={request}
          onBack={() => setSelected(null)}
        />
      </div>
    )
  return (
    <section
      aria-label="Pull request pipeline runs"
      className="mb-4 min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border-hairline bg-surface-l2/60 px-4 py-2.5">
        <div className="mr-auto">
          <h3 className="text-xs font-medium text-ink-primary">Linked pipeline runs</h3>
          <p className="mt-0.5 text-xs text-ink-tertiary">
            For commit <code className="font-mono">{sha.slice(0, 8)}</code> · Tracked separately
            from check reports.
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={!connected || busy}
          onClick={() => void load(undefined, true)}
        >
          <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} /> Refresh runs
        </Button>
      </div>
      {error && (
        <p role="alert" className="px-4 pt-3 text-xs text-destructive [overflow-wrap:anywhere]">
          {error}
        </p>
      )}
      {notice && <p className="px-4 pt-3 text-xs text-ink-secondary">{notice}</p>}
      {!runs.length && (
        <p role="status" className="p-4 text-xs text-ink-secondary">
          {busy
            ? 'Looking for runs for this commit…'
            : !connected
              ? 'Connect to load pipeline runs.'
              : next
                ? 'No matching runs on the loaded pages. Check older runs below.'
                : 'No pipeline runs found for this commit.'}
        </p>
      )}
      <div className="divide-y divide-border-hairline">
        {runs.map((run) => (
          <div key={run.id} className="flex min-w-0 items-center gap-2 px-2">
            <button
              type="button"
              className="group flex min-w-0 flex-1 items-center gap-3 rounded-[var(--radius-control)] px-2 py-2.5 text-left motion-safe:transition-colors hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => setSelected({ id: run.id, url: run.url })}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <PipelineState status={run.status} />
                  <span className="font-mono text-xs text-ink-tertiary">
                    #{run.number || run.id}
                  </span>
                </div>
                <p className="mt-1 truncate text-sm font-medium text-ink-primary">{run.title}</p>
                <p className="mt-0.5 truncate text-xs text-ink-secondary">
                  {run.workflow ? `Workflow: ${run.workflow}` : `Branch: ${run.ref}`} ·{' '}
                  {formatDateTime(run.updatedAt)}
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-ink-tertiary" />
            </button>
            <a
              className="rounded-[var(--radius-sm)] p-2 text-ink-tertiary hover:bg-control-hover hover:text-ink-primary"
              href={run.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${run.title} on provider`}
            >
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        ))}
      </div>
      {next && (
        <div className="border-t border-border-hairline px-4 py-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || !connected}
            onClick={() => void load(next)}
          >
            Check older runs
          </Button>
        </div>
      )}
    </section>
  )
}
