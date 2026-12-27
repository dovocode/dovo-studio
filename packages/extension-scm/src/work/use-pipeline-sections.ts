import { useEffect, useRef } from 'react'
import { Effect, Schema } from 'effect'
import {
  combinePipelineSectionsForDisplay,
  matchingPipelineSection,
  pipelineRevision,
  samePipelineRun,
  forgePipelineDetailSchema,
  mutableStruct,
  type ForgePipelineDetail,
  type RuntimeReadCache,
} from '@dovo/protocol'

import { useApplicationState } from '@dovo/studio-core/state'
import { startPolling, appendUniqueRows } from '@dovo/studio-core'

type Section = 'jobs' | 'graph'
type Input = {
  overview?: ForgePipelineDetail
  cacheKey: string
  readCache?: RuntimeReadCache | null
  enabled: boolean
  refreshToken: number
  load: (
    section: Section,
    cursor: string | undefined,
    refresh: boolean,
    revision: string,
  ) => Promise<ForgePipelineDetail>
  refreshOverview: () => void
}
const cachedSchema = mutableStruct({
  ...forgePipelineDetailSchema.fields,
  overviewOnly: Schema.optional(Schema.Boolean),
  loadedPages: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
    ),
  ),
})
const MAX_RETAINED_PIPELINE_SECTIONS = 64
const retainedPipelineSections = new WeakMap<object, Map<string, ForgePipelineDetail>>()
function rememberPipelineSection(
  owner: object | null | undefined,
  key: string,
  value: ForgePipelineDetail,
) {
  if (!owner) return
  let map = retainedPipelineSections.get(owner)
  if (!map) {
    map = new Map()
    retainedPipelineSections.set(owner, map)
  }
  map.delete(key)
  map.set(key, value)
  while (map.size > MAX_RETAINED_PIPELINE_SECTIONS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

function useSection(input: Input, section: Section) {
  const { overview, cacheKey, readCache, enabled, refreshToken, load } = input
  const revision = overview ? pipelineRevision(overview.run) : ''
  const identityKey = JSON.stringify([
    cacheKey,
    'section',
    section,
    overview?.run.attempt,
    overview?.run.sha,
    overview?.destination,
    overview?.run.url,
  ])
  const key = JSON.stringify([
    cacheKey,
    'section',
    section,
    revision,
    overview?.destination,
    overview?.run.url,
  ])
  const [state, setState] = useApplicationState<{
    scope: string
    identity: string
    value?: ForgePipelineDetail
    retained: boolean
    error: string
    cacheError: string
    busy: boolean
    tick: number
  }>(() => {
    const initial =
      (readCache ? retainedPipelineSections.get(readCache)?.get(key) : undefined) ??
      (readCache ? retainedPipelineSections.get(readCache)?.get(identityKey) : undefined)
    return {
      scope: key,
      identity: identityKey,
      value: initial ? { ...initial, stale: true } : undefined,
      retained: !!initial,
      error: '',
      cacheError: '',
      busy: false,
      tick: 0,
    }
  })
  const forceNext = useRef(false)
  const moreNext = useRef<string | undefined>(undefined)
  const depth = useRef(1)
  const token = useRef(refreshToken)
  const loadRef = useRef(load)
  loadRef.current = load
  const currentValue =
    state.scope === key || state.identity === identityKey ? state.value : undefined
  const latestValue = useRef<ForgePipelineDetail | undefined>(currentValue)
  latestValue.current = currentValue
  const mountedScope = useRef({ key, identityKey, readCache })
  useEffect(() => {
    const prev = mountedScope.current
    if (prev.key === key && prev.readCache === readCache) return
    const sameRun = prev.identityKey === identityKey && prev.readCache === readCache
    mountedScope.current = { key, identityKey, readCache }
    if (!sameRun) depth.current = 1
    moreNext.current = undefined
    const retained =
      (readCache ? retainedPipelineSections.get(readCache)?.get(key) : undefined) ??
      (sameRun && latestValue.current
        ? latestValue.current
        : readCache
          ? retainedPipelineSections.get(readCache)?.get(identityKey)
          : undefined)
    // Preserve live freshness across same-run updatedAt ticks so active runs keep rendering
    // their jobs and workflow without flashing "Loading..." or "showing cached data."
    const seeded = retained ? (sameRun ? retained : { ...retained, stale: true }) : undefined
    latestValue.current = seeded
    setState((current) => ({
      ...current,
      scope: key,
      identity: identityKey,
      value: seeded,
      retained: !!seeded,
      error: '',
      cacheError: '',
      busy: false,
    }))
  }, [key, identityKey, readCache])
  useEffect(() => {
    let stopped = false
    let hydrated = false
    let hydrationError = ''
    let swrPending = false
    setState((current) => (current.cacheError ? { ...current, cacheError: '' } : current))
    const invalidated = token.current !== refreshToken
    if (invalidated) {
      forceNext.current = true
      token.current = refreshToken
      setState((current) => ({
        ...current,
        value: current.value ? { ...current.value, stale: true } : undefined,
      }))
    }
    let force = forceNext.current
    let cursor = moreNext.current
    if (enabled) {
      forceNext.current = false
      moreNext.current = undefined
    }
    const loadSection = async () => {
      const publish = async (value: ForgePipelineDetail, pages: number) => {
        if (stopped) return
        const unchanged =
          latestValue.current !== undefined &&
          depth.current === pages &&
          JSON.stringify(latestValue.current) === JSON.stringify(value)
        latestValue.current = unchanged ? latestValue.current : value
        if (!unchanged) {
          rememberPipelineSection(readCache, key, value)
          rememberPipelineSection(readCache, identityKey, value)
          setState((current) => ({
            ...current,
            value,
            retained: false,
            error: value.refreshError ?? '',
          }))
        } else {
          setState((current) => (current.retained ? { ...current, retained: false } : current))
        }
        if (!unchanged && matchingPipelineSection(overview, value)) {
          depth.current = pages
          try {
            await readCache?.write(key, { ...value, loadedPages: pages })
            if (!stopped) setState((current) => ({ ...current, cacheError: hydrationError }))
          } catch {
            if (!stopped)
              setState((current) => ({
                ...current,
                cacheError: `${section === 'jobs' ? 'Jobs' : 'Workflow'} loaded, but could not be saved for offline use.`,
              }))
          }
        }
      }
      try {
        if (!hydrated) {
          hydrated = true
          if (cacheKey && readCache) {
            try {
              if (invalidated) {
                await readCache.remove(key)
                const legacy = await readCache.read(cacheKey, cachedSchema)
                if (legacy && !legacy.value.overviewOnly) await readCache.remove(cacheKey)
              }
              const saved = invalidated
                ? undefined
                : ((await readCache.read(key, cachedSchema)) ??
                  (await readCache.read(cacheKey, cachedSchema)))
              if (stopped) return
              if (
                saved &&
                !saved.value.overviewOnly &&
                matchingPipelineSection(overview, saved.value)
              ) {
                depth.current = saved.value.loadedPages ?? 1
                if (!latestValue.current) latestValue.current = { ...saved.value, stale: true }
                setState((current) => ({
                  ...current,
                  value: current.value ?? { ...saved.value, stale: true },
                  error: '',
                }))
              }
            } catch {
              hydrationError = invalidated
                ? `Saved ${section} could not be cleared. Live data is still available.`
                : `Saved ${section} could not be read from this device.`
              if (!stopped) setState((current) => ({ ...current, cacheError: hydrationError }))
            }
          }
        }
        if (!enabled || !overview || !(document.visibilityState === 'visible')) return
        const refresh = force
        force = false
        const nextCursor = cursor
        cursor = undefined
        const existing = latestValue.current
        const alreadyFresh =
          matchingPipelineSection(overview, existing) && !existing?.stale && !existing?.refreshError
        // Workflow dependency graphs for a commit SHA do not change once loaded cleanly.
        if (section === 'graph' && alreadyFresh && !refresh && !nextCursor) {
          swrPending = false
          return
        }
        const showBusy = !samePipelineRun(overview, existing) || refresh || !!nextCursor
        if (showBusy) setState((current) => ({ ...current, busy: true }))
        let value = await loadRef.current(section, nextCursor, refresh, revision)
        if (stopped) return
        swrPending = !!value.stale && !value.refreshError
        if (
          !refresh &&
          !nextCursor &&
          value.stale &&
          !value.refreshError &&
          alreadyFresh &&
          matchingPipelineSection(existing, value)
        )
          return
        if (nextCursor && existing) {
          if (!matchingPipelineSection(existing, value)) {
            await publish(value, 1)
            throw new Error(
              'The pipeline attempt changed. Refresh its overview before loading more jobs.',
            )
          }
          value = { ...value, jobs: appendUniqueRows(existing.jobs, value.jobs) }
          await publish(value, Math.min(500, depth.current + 1))
        } else {
          const wanted = section === 'jobs' ? depth.current : 1
          let pages = 1
          let accumulated = value
          while (
            !stopped &&
            accumulated.next &&
            pages < wanted &&
            matchingPipelineSection(overview, accumulated)
          ) {
            const next = await loadRef.current(section, accumulated.next, refresh, revision)
            if (stopped) return
            if (!matchingPipelineSection(accumulated, next)) {
              await publish(next, 1)
              throw new Error(
                'The pipeline attempt changed while jobs were loading. Refresh its overview.',
              )
            }
            accumulated = {
              ...next,
              jobs: appendUniqueRows(accumulated.jobs, next.jobs),
              stale: accumulated.stale || next.stale,
              refreshError: accumulated.refreshError ?? next.refreshError,
            }
            swrPending = !!accumulated.stale && !accumulated.refreshError
            pages++
          }
          await publish(accumulated, pages)
        }
      } catch (error) {
        swrPending = false
        if (!stopped)
          setState((current) => ({
            ...current,
            error: error instanceof Error ? error.message : String(error),
            value: current.value ? { ...current.value, stale: true } : undefined,
          }))
      } finally {
        if (!stopped) setState((current) => ({ ...current, busy: false }))
      }
    }
    const polling = startPolling(
      Effect.tryPromise({
        try: loadSection,
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
      {
        interval: () => (swrPending ? 2_000 : 30_000),
        onError: (error) => {
          if (!stopped) setState((current) => ({ ...current, error: error.message }))
        },
      },
    )
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
    }
  }, [key, cacheKey, readCache, enabled, refreshToken, state.tick])
  return {
    detail: currentValue,
    retained: state.retained,
    ready:
      matchingPipelineSection(overview, currentValue) || samePipelineRun(overview, currentValue),
    busy: state.scope === key && state.busy,
    error:
      (state.scope === key ? state.error || state.cacheError : '') ||
      currentValue?.refreshError ||
      '',
    refresh: () => {
      forceNext.current = true
      setState((current) => ({ ...current, tick: current.tick + 1 }))
    },
    more: () => {
      if (
        enabled &&
        !state.busy &&
        matchingPipelineSection(overview, currentValue) &&
        currentValue?.next
      ) {
        moreNext.current = currentValue.next
        setState((current) => ({ ...current, tick: current.tick + 1 }))
      }
    },
  }
}
export function usePipelineSections(input: Input) {
  const jobs = useSection(input, 'jobs')
  const graph = useSection(input, 'graph')
  const refresh = useRef(input.refreshOverview)
  refresh.current = input.refreshOverview
  const discovered = [jobs, graph].find(
    (section) =>
      !section.retained &&
      section.detail &&
      !section.detail.stale &&
      input.overview &&
      !matchingPipelineSection(input.overview, section.detail),
  )?.detail
  const discoveredKey = discovered
    ? JSON.stringify([
        input.cacheKey,
        discovered.destination,
        discovered.run.url,
        pipelineRevision(discovered.run),
      ])
    : ''
  const lastDiscovered = useRef('')
  const lastDriftRefresh = useRef(0)
  const driftOnly =
    !!discovered &&
    !!input.overview &&
    discovered.run.attempt === undefined &&
    input.overview.run.attempt === undefined &&
    discovered.run.sha === input.overview.run.sha &&
    discovered.destination === input.overview.destination &&
    discovered.run.url === input.overview.run.url
  useEffect(() => {
    if (!discoveredKey || lastDiscovered.current === discoveredKey) return
    const now = Date.now()
    if (driftOnly && now - lastDriftRefresh.current < 15_000) return
    lastDiscovered.current = discoveredKey
    if (driftOnly) lastDriftRefresh.current = now
    refresh.current()
  }, [discoveredKey, driftOnly])
  return {
    jobs,
    graph,
    detail: combinePipelineSectionsForDisplay(input.overview, jobs.detail, graph.detail),
  }
}
