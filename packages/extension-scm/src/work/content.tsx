import {
  forgePipelineComparisonSchema,
  matchingPipelineSection,
  pipelineRevision,
  pipelineSignal,
} from '@dovo/protocol'
import { PipelineComparison } from './pipeline-comparison'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { jiraPromiseReader } from '@dovo/studio-core/jira-reads'
import { useIssueDiscussion } from './use-issue-discussion'
import { usePipelineSections } from './use-pipeline-sections'
import { PipelineSectionStatus } from './pipeline-section-status'
import {
  useDetailReader,
  recheckSourceReader,
  sourceReadGuard,
  sourceIdentityInput,
} from '../connections/source-readers'
import { useIssueSources, workRemoteKey } from './work-sources'
import { integrationMutationError } from '../connections/mutation-error'
import { readWorkDetailCache, sectionCacheScope, workDetailCacheKeys } from './work-detail-cache'
import { useApplicationState } from '@dovo/studio-core/state'
import { WorkForm } from './work-form'
import { IssueDetail } from './issue-detail'
import { formatDate } from './format-date'
import { PipelineDetail as PipelineDetailView } from './pipeline-detail'
import { PipelineState } from './pipeline-state'
import { ArrowLeft, GitBranch, Search, CircleDot, MoreHorizontal, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Effect, Schema } from 'effect'
import {
  startPolling,
  issueLabel,
  issueEditInput,
  matchesWorkItem,
  pipelineActionAllowed,
  type ForgeIssue,
  type ForgePipeline,
  appendUniqueRows,
  RequestScope,
  forgeIssueActionSchema,
  forgeWorkOptionsSchema,
  forgeIssuePageSchema,
  forgeIssueDetailSchema,
  forgePipelinePageSchema,
  forgePipelineDetailSchema,
  forgeWorkResultSchema,
  type ForgeWorkOptions,
  type ForgeIssueDetail,
  type ForgePipelineSection,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { decode } from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  PageHeader,
  ChoicePicker,
  Input,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DropdownMenu,
} from '@dovo/studio-ui'
type Mode = 'issues' | 'pipelines'
type PipelineDetail = Schema.Schema.Type<typeof forgePipelineDetailSchema>
type RetainedWorkDetail = {
  options?: ForgeWorkOptions
  issue?: ForgeIssueDetail
  pipeline?: PipelineDetail
}
const MAX_RETAINED_WORK_DETAILS = 64
const retainedWorkDetails = new WeakMap<object, Map<string, RetainedWorkDetail>>()
function rememberWorkDetail(
  owner: object | null | undefined,
  key: string,
  patch: RetainedWorkDetail,
) {
  if (!owner) return
  let map = retainedWorkDetails.get(owner)
  if (!map) {
    map = new Map()
    retainedWorkDetails.set(owner, map)
  }
  const merged = { ...map.get(key), ...patch }
  map.delete(key)
  map.set(key, merged)
  while (map.size > MAX_RETAINED_WORK_DETAILS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}
function peekRetainedWorkDetail(
  owner: object | null | undefined,
  key: string,
): RetainedWorkDetail | undefined {
  return owner ? retainedWorkDetails.get(owner)?.get(key) : undefined
}
export function WorkContent({
  repositoryId,
  jiraSourceId,
  repositoryName,
  collectionHeader,
  branch = '',
  initialSelected,
  initialSearch,
  initialSourceURL,
  initialIssue,
  initialPipeline,
  mode,
  request,
  connected,
  active = true,
  onBack,
  preview = false,
  pane = false,
  onChanged,
}: {
  repositoryId?: string
  jiraSourceId?: string
  repositoryName: string
  collectionHeader: ReactNode
  branch?: string
  initialSelected?: string
  initialSearch?: string
  initialSourceURL?: string
  initialIssue?: ForgeIssue
  initialPipeline?: ForgePipeline
  mode: Mode
  request: WorkspaceContextValue['request']
  connected: boolean
  active?: boolean
  onBack?: () => void
  preview?: boolean
  /** Put the detail body in a desktop work pane below a header on the canvas. */
  pane?: boolean
  onChanged?: () => void
}) {
  const uiText = useInterfaceText()

  const [options, setOptions] = useApplicationState<ForgeWorkOptions | undefined>(undefined)
  const [rows, setRows] = useApplicationState<Array<ForgeIssue | ForgePipeline>>([])
  const [search, setSearch] = useApplicationState(initialSearch ?? '')
  const [next, setNext] = useApplicationState<string | undefined>(undefined)
  const [cursor, setCursor] = useApplicationState<string | undefined>(undefined)
  const [state, setState] = useApplicationState('all')
  const [selected, setSelected] = useApplicationState(initialSelected ?? '')
  const [issueOverview, setIssue, issueRef] = useApplicationState<ForgeIssueDetail | undefined>(
    () =>
      initialIssue && initialSelected === initialIssue.id
        ? {
            issue: initialIssue,
            destination: initialIssue.destination,
            comments: [],
            stale: true,
          }
        : undefined,
  )
  const [pipelineOverview, setPipeline] = useApplicationState<PipelineDetail | undefined>(() =>
    initialPipeline && initialSelected === initialPipeline.id
      ? {
          run: initialPipeline,
          destination: initialPipeline.destination,
          jobs: [],
          stale: true,
        }
      : undefined,
  )
  const pipelineRef = useRef<PipelineDetail | undefined>(pipelineOverview)
  pipelineRef.current = pipelineOverview
  const [revision, reload] = useApplicationState(0)
  const [sectionRevision, reloadSections] = useApplicationState(0)
  const refreshAll = useCallback(() => {
    reload((value) => value + 1)
    reloadSections((value) => value + 1)
  }, [reload, reloadSections])
  const [error, setError, errorRef] = useApplicationState('')
  const [message, setMessage] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [stale, setStale] = useApplicationState(false)
  const [form, setForm] = useApplicationState<
    'create' | 'edit' | 'comment' | 'run' | 'transition' | null
  >(null)
  const [confirm, updateConfirm] = useApplicationState<
    'rerun' | 'cancel' | 'enable' | 'disable' | null
  >(null)
  const loadedDetailPages = useRef(1)
  const confirmationDestination = useRef<string | undefined>(undefined)
  const setConfirm = (action: typeof confirm) => {
    confirmationDestination.current = action
      ? (pipeline?.destination ?? pipeline?.run.destination ?? options?.destination)
      : undefined
    updateConfirm(action)
  }
  const pending = useRef(false)
  const requests = useRef(new RequestScope())
  const target = useMemo(
    () =>
      jiraSourceId
        ? {
            jiraSourceId,
          }
        : {
            repositoryId,
          },
    [jiraSourceId, repositoryId],
  )
  const selectContentWorkspace = useCallback(
    (store: WorkspaceContextValue) => {
      const repo = store.workspace.repositories.find((item) => item.id === repositoryId)
      const jira = store.workspace.jiraSources?.find((source) => source.id === jiraSourceId)
      return {
        readCache: store.readCache,
        activeRuntimeId: store.activeRuntimeId,
        repositoryPath: repo?.path,
        repositoryForge: repo?.forge,
        jiraId: jira?.id,
        jiraSite: jira?.site,
        jiraProject: jira?.project,
        githubPipelineComparisonSupported:
          store.snapshot?.githubPipelineComparisonSupported === true,
      }
    },
    [repositoryId, jiraSourceId],
  )
  const {
    readCache,
    activeRuntimeId,
    repositoryPath,
    repositoryForge,
    jiraId,
    jiraSite,
    jiraProject,
    githubPipelineComparisonSupported,
  } = useSelectedWorkspace(selectContentWorkspace)
  const sources = useIssueSources(true, false)
  const origin = sources.find(
    (source) =>
      source.runtimeId === activeRuntimeId &&
      (jiraSourceId ? source.jira?.id === jiraSourceId : source.repository?.id === repositoryId),
  )
  const { reader, destination, readerIdentity } = useDetailReader(
    origin,
    sources,
    JSON.stringify([mode, selected]),
    workRemoteKey,
    false,
    active,
  )
  const readConnected = active && (reader?.connected ?? (!origin && connected))
  // Initial identity verification completes for the same scope after sourceReadGuard() already
  // awaited it; keep the active read instead of cancelling and flickering back to a loading state.
  const readerTarget = useRef<{
    key?: string
    scope?: string
    connected?: boolean
    readCache?: typeof readCache
    readerIdentity?: string
    destination?: string
    version: number
  }>({ version: 0 })
  const prevTarget = readerTarget.current
  const transportChanged =
    prevTarget.key !== reader?.key ||
    prevTarget.scope !== reader?.scope ||
    prevTarget.connected !== reader?.connected ||
    prevTarget.readCache !== reader?.readCache
  const verifiedChanged =
    !transportChanged &&
    ((prevTarget.readerIdentity !== undefined && prevTarget.readerIdentity !== readerIdentity) ||
      (prevTarget.destination !== undefined && prevTarget.destination !== destination))
  if (transportChanged || verifiedChanged) {
    readerTarget.current = {
      key: reader?.key,
      scope: reader?.scope,
      connected: reader?.connected,
      readCache: reader?.readCache,
      readerIdentity,
      destination,
      version: prevTarget.version + 1,
    }
  } else {
    if (prevTarget.readerIdentity === undefined && readerIdentity !== undefined)
      prevTarget.readerIdentity = readerIdentity
    if (prevTarget.destination === undefined && destination !== undefined)
      prevTarget.destination = destination
  }
  const readerVersion = readerTarget.current.version
  const latestReader = useRef({ reader, destination, originKey: origin?.key, request })
  latestReader.current = { reader, destination, originKey: origin?.key, request }
  const keys = workDetailCacheKeys(
    {
      repository:
        repositoryPath !== undefined || repositoryForge !== undefined
          ? ({
              id: repositoryId ?? '',
              path: repositoryPath ?? '',
              forge: repositoryForge,
            } as WorkspaceContextValue['workspace']['repositories'][number])
          : undefined,
      jira: jiraId
        ? ({
            id: jiraId,
            site: jiraSite ?? '',
            project: jiraProject ?? '',
          } as NonNullable<WorkspaceContextValue['workspace']['jiraSources']>[number])
        : undefined,
    },
    mode,
    selected,
  )
  const optionsKey = keys.options
  const detailKey = keys.detail
  const loadPipelineSection = useCallback(
    async (
      section: ForgePipelineSection,
      cursor: string | undefined,
      refresh: boolean,
      revision: string,
    ) => {
      const { reader, destination, originKey, request } = latestReader.current
      const guard = reader ? await Effect.runPromise(sourceReadGuard(reader)) : undefined
      const value = await (reader?.request ?? request)(
        '/api/scm/work/pipelines/detail',
        {
          ...(reader ? sourceIdentityInput(reader) : target),
          ...guard,
          id: selected,
          section,
          cursor,
          refresh,
          revision,
        },
        forgePipelineDetailSchema,
      ).catch((error: unknown) => {
        if (reader) void Effect.runPromise(recheckSourceReader(reader, error))
        throw error
      })
      if (selected === initialSelected && initialSourceURL && value.run.url !== initialSourceURL)
        throw new Error('This pipeline source changed. Open the original source below.')
      return reader && reader.key !== originKey
        ? { ...value, destination, run: { ...value.run, destination } }
        : value
    },
    [readerVersion, target, selected, initialSelected, initialSourceURL],
  )
  const pipelineSections = usePipelineSections({
    overview:
      mode === 'pipelines' && pipelineOverview?.run.id === selected ? pipelineOverview : undefined,
    ...sectionCacheScope(mode === 'pipelines', detailKey, readCache),
    enabled: mode === 'pipelines' && !!selected && readConnected,
    refreshToken: sectionRevision,
    load: loadPipelineSection,
    refreshOverview: () => reload((value) => value + 1),
  })
  const pipeline = pipelineSections.detail
  const loadIssueDiscussion = useCallback(
    async (
      section: 'discussion',
      cursor: string | undefined,
      refresh: boolean,
      revision: string,
    ) => {
      const { reader, destination, originKey, request } = latestReader.current
      const guard = reader ? await Effect.runPromise(sourceReadGuard(reader)) : undefined
      const value = await jiraPromiseReader(
        reader?.readCache ?? readCache ?? request,
        reader?.scope ?? detailKey,
        reader?.request ?? request,
      )(
        '/api/scm/work/issues/detail',
        {
          ...(reader ? sourceIdentityInput(reader) : target),
          ...guard,
          id: selected,
          section,
          cursor,
          refresh,
          revision,
        },
        forgeIssueDetailSchema,
      ).catch((error: unknown) => {
        if (reader) void Effect.runPromise(recheckSourceReader(reader, error))
        throw error
      })
      if (selected === initialSelected && initialSourceURL && value.issue.url !== initialSourceURL)
        throw new Error('This issue source changed. Open the original source below.')
      return reader && reader.key !== originKey
        ? { ...value, destination, issue: { ...value.issue, destination } }
        : value
    },
    [readerVersion, readCache, detailKey, target, selected, initialSelected, initialSourceURL],
  )
  const discussion = useIssueDiscussion({
    overview:
      jiraSourceId && issueOverview?.issue.id === selected && !!issueOverview.issue.revision
        ? issueOverview
        : undefined,
    ...sectionCacheScope(!!jiraSourceId && mode === 'issues', detailKey, readCache),
    enabled: !!jiraSourceId && mode === 'issues' && !!selected && readConnected,
    refreshToken: sectionRevision,
    load: loadIssueDiscussion,
    refreshOverview: () => reload((value) => value + 1),
  })
  const issue = jiraSourceId ? (discussion.issue ?? issueOverview) : issueOverview
  const [workOptionsError, setWorkOptionsError, optionsErrorRef] = useApplicationState('')
  const [optionsRevision, reloadOptions] = useApplicationState(0)
  const consumedOptions = useRef({ revision: 0, optionsRevision: 0 })
  useEffect(() => {
    if (
      (!jiraSourceId && mode !== 'pipelines') ||
      !selected ||
      !readConnected ||
      (jiraSourceId && !issueOverview)
    )
      return
    let stopped = false
    let force =
      consumedOptions.current.revision !== revision ||
      consumedOptions.current.optionsRevision !== optionsRevision
    let lastOptions: ForgeWorkOptions | undefined
    const polling = startPolling(
      Effect.tryPromise({
        try: async () => {
          if (document.visibilityState !== 'visible') return
          const { reader, destination, originKey, request } = latestReader.current
          const guard = reader ? await Effect.runPromise(sourceReadGuard(reader)) : undefined
          const value = await jiraPromiseReader(
            reader?.readCache ?? readCache ?? request,
            reader?.scope ?? detailKey,
            reader?.request ?? request,
          )(
            '/api/scm/work/options',
            {
              ...(reader ? sourceIdentityInput(reader) : target),
              ...guard,
              area: mode,
              ...(jiraSourceId ? { refresh: force } : {}),
            },
            forgeWorkOptionsSchema,
          )
          if (stopped) return
          force = false
          consumedOptions.current = { revision, optionsRevision }
          const options = reader && reader.key !== originKey ? { ...value, destination } : value
          const unchanged =
            value === lastOptions ||
            (lastOptions !== undefined && JSON.stringify(value) === JSON.stringify(lastOptions))
          if (!unchanged) setOptions(options)
          setWorkOptionsError('')
          if (!unchanged) await readCache?.write(optionsKey, options)
          lastOptions = value
        },
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
      {
        interval: () => (optionsErrorRef.current ? 60_000 : 300_000),
        onError: (error) => {
          const { reader } = latestReader.current
          if (reader) void Effect.runPromise(recheckSourceReader(reader, error))
          if (!stopped) setWorkOptionsError(error.message)
        },
      },
    )
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
    }
  }, [
    mode,
    selected,
    readConnected,
    readerVersion,
    target,
    readCache,
    optionsKey,
    revision,
    optionsRevision,
    jiraSourceId,
    !!issueOverview,
  ])
  const consumedRevision = useRef(0)
  const cacheScope = useRef({ detailKey, readCache })
  const base = '/api/scm/work/'
  useEffect(() => {
    let stopped = false
    let liveDetail = false
    let liveFinished = false
    let force = revision > consumedRevision.current
    pending.current = false
    const sameSource =
      cacheScope.current.detailKey === detailKey && cacheScope.current.readCache === readCache
    cacheScope.current = { detailKey, readCache }
    const memoryCached = peekRetainedWorkDetail(readCache, detailKey)
    const hasLoadedDetail =
      (sameSource &&
        (mode === 'pipelines'
          ? pipelineRef.current?.run.id === selected
          : issueRef.current?.issue.id === selected)) ||
      (mode === 'pipelines'
        ? memoryCached?.pipeline?.run.id === selected
        : memoryCached?.issue?.issue.id === selected)
    if (!hasLoadedDetail || force) {
      setStale(true)
      setBusy(true)
    }
    if (!sameSource || force) setError('')
    setIssue((value) => {
      if (sameSource && value?.issue.id === selected) return value
      if (memoryCached?.issue?.issue.id === selected) return memoryCached.issue
      if (initialIssue && selected === initialIssue.id)
        return {
          issue: initialIssue,
          destination: initialIssue.destination,
          comments: [],
          stale: true,
        }
      return undefined
    })
    setPipeline((value) => {
      if (sameSource && value?.run.id === selected) return value
      if (memoryCached?.pipeline?.run.id === selected) return memoryCached.pipeline
      if (initialPipeline && selected === initialPipeline.id)
        return {
          run: initialPipeline,
          destination: initialPipeline.destination,
          jobs: [],
          stale: true,
        }
      return undefined
    })
    if (!sameSource) {
      setOptions(memoryCached?.options)
      setWorkOptionsError('')
      loadedDetailPages.current = 1
    }
    let lastIssue: ForgeIssueDetail | undefined
    let savedIssue: ForgeIssueDetail | undefined
    let swrPending = false
    let hadFreshList = false
    let lastListRows: Array<ForgeIssue | ForgePipeline> | undefined
    // Saved content can appear first, but it never holds the live request.
    void (async () => {
      if (selected && readCache && (revision === 0 || !sameSource)) {
        try {
          const saved = await readWorkDetailCache(
            readCache,
            { options: optionsKey, detail: detailKey },
            mode,
            selected === initialSelected ? initialSourceURL : undefined,
          )
          if (stopped || liveDetail) return
          if (saved.options) setOptions(saved.options)
          if (saved.issue) setIssue(saved.issue)
          if (saved.pipeline) setPipeline(saved.pipeline)
          loadedDetailPages.current = saved.issue?.loadedPages ?? saved.pipeline?.loadedPages ?? 1
        } catch (error) {
          if (!stopped && !liveFinished)
            setError(error instanceof Error ? error.message : 'Saved details could not be read.')
        }
      }
    })()
    const load = async () => {
      if (stopped || pending.current) return
      const valid = requests.current.begin()
      const current = () => !stopped && valid()
      const save = async (key: string, value: unknown) => {
        if (!readCache || !current()) return false
        try {
          await readCache.write(key, value)
          return true
        } catch {
          if (current()) setError('Details loaded, but could not be saved for offline use.')
          return false
        }
      }
      let attempted = false
      try {
        if (!current() || !readConnected || document.visibilityState !== 'visible') return
        attempted = true
        const { reader, destination, originKey, request } = latestReader.current
        const readGuard = reader ? await Effect.runPromise(sourceReadGuard(reader)) : undefined
        if (!current()) return
        const readRequest = jiraPromiseReader(
          readCache ?? request,
          reader?.scope ?? detailKey,
          reader?.request ?? request,
        )
        const readTarget = {
          ...(reader ? sourceIdentityInput(reader) : target),
          ...readGuard,
        }
        const refresh = force
        force = false
        consumedRevision.current = revision
        if (mode === 'pipelines' && selected) {
          let data = await readRequest(
            base + 'pipelines/detail',
            { ...readTarget, id: selected, refresh, section: 'overview' },
            forgePipelineDetailSchema,
          )
          if (!current()) return
          if (
            selected === initialSelected &&
            initialSourceURL &&
            data.run.url !== initialSourceURL
          ) {
            setPipeline(undefined)
            throw new Error('This pipeline source changed. Open the original source below.')
          }
          if (reader && reader.key !== originKey)
            data = { ...data, destination, run: { ...data.run, destination } }
          liveDetail = true
          swrPending = !!data.stale && !data.refreshError
          const existing = pipelineRef.current
          const keepFresh =
            !refresh &&
            data.stale &&
            !data.refreshError &&
            existing &&
            !existing.stale &&
            !existing.refreshError &&
            matchingPipelineSection(existing, data)
          if (!keepFresh) {
            const samePipeline =
              existing !== undefined && JSON.stringify(existing) === JSON.stringify(data)
            if (!samePipeline) {
              setPipeline(data)
              rememberWorkDetail(readCache, detailKey, { pipeline: data })
            }
            setStale(!!data.stale || !!data.refreshError)
            setError(data.refreshError ?? '')
            if (!samePipeline) await save(detailKey, { ...data, overviewOnly: true })
          } else {
            setStale(false)
            setError(data.refreshError ?? '')
          }
          return
        }
        if (jiraSourceId && mode === 'issues' && selected) {
          let data = await readRequest(
            base + 'issues/detail',
            { ...readTarget, id: selected, refresh, section: 'overview' },
            forgeIssueDetailSchema,
          )
          if (!current()) return
          if (
            selected === initialSelected &&
            initialSourceURL &&
            data.issue.url !== initialSourceURL
          ) {
            setIssue(undefined)
            throw new Error('This issue source changed. Open the original source below.')
          }
          const unchanged = data === lastIssue || data === issueRef.current
          const raw = data
          if (reader && reader.key !== originKey)
            data = { ...data, destination, issue: { ...data.issue, destination } }
          liveDetail = true
          if (!unchanged) {
            setIssue(data)
            rememberWorkDetail(readCache, detailKey, { issue: data })
          }
          setStale(!!data.stale || !!data.refreshError)
          setError(data.refreshError ?? '')
          if (raw !== savedIssue && (await save(detailKey, { ...data, overviewOnly: true })))
            savedIssue = raw
          lastIssue = raw
          return
        }
        const loadedOptions = await readRequest(
          base + 'options',
          {
            ...readTarget,
            area: mode,
          },
          forgeWorkOptionsSchema,
        )
        if (!current()) return
        const opts =
          reader && reader.key !== originKey ? { ...loadedOptions, destination } : loadedOptions
        setOptions(opts)
        if (selected) rememberWorkDetail(readCache, detailKey, { options: opts })
        if (!(mode === 'issues' ? opts.issues : opts.pipelines)) {
          setRows([])
          return
        }
        if (selected) {
          if (mode === 'issues') {
            let data = await readRequest(
              base + 'issues/detail',
              {
                ...readTarget,
                id: selected,
                refresh,
              },
              forgeIssueDetailSchema,
            )
            if (current()) {
              if (
                selected === initialSelected &&
                initialSourceURL &&
                data.issue.url !== initialSourceURL
              ) {
                setIssue(undefined)
                throw new Error('This issue source changed. Open the original source below.')
              }
              let pages = 1
              const wanted = refresh ? 1 : loadedDetailPages.current
              while (data.next && pages < wanted) {
                const next = await readRequest(
                  base + 'issues/detail',
                  {
                    ...readTarget,
                    id: selected,
                    cursor: data.next,
                    refresh,
                  },
                  forgeIssueDetailSchema,
                )
                if (!current()) return
                if (next.issue.url !== data.issue.url) throw new Error('This issue source changed.')
                data = {
                  ...next,
                  comments: appendUniqueRows(data.comments, next.comments),
                  stale: data.stale || next.stale,
                  refreshError: data.refreshError || next.refreshError,
                }
                pages++
              }
              loadedDetailPages.current = pages
              if (reader && reader.key !== originKey)
                data = { ...data, destination, issue: { ...data.issue, destination } }
              liveDetail = true
              swrPending = !!data.stale && !data.refreshError
              setIssue(data)
              rememberWorkDetail(readCache, detailKey, { issue: data })
              setStale(!!data.stale || !!data.refreshError)
              setError(data.refreshError ?? '')
              await save(detailKey, { ...data, loadedPages: loadedDetailPages.current })
            }
          }
        } else {
          const data =
            mode === 'issues'
              ? await readRequest(
                  base + 'issues/list',
                  {
                    ...readTarget,
                    state,
                    cursor,
                    refresh,
                  },
                  forgeIssuePageSchema,
                )
              : await readRequest(
                  base + 'pipelines/list',
                  {
                    ...readTarget,
                    cursor,
                    refresh,
                  },
                  forgePipelinePageSchema,
                )
          if (current()) {
            swrPending = !!data.stale && !data.refreshError
            const sameItems =
              lastListRows !== undefined &&
              JSON.stringify(lastListRows) === JSON.stringify(data.items)
            const keepFreshList =
              !refresh && !!data.stale && !data.refreshError && hadFreshList && sameItems
            if (!data.stale && !data.refreshError) hadFreshList = true
            lastListRows = data.items
            setRows((previous) =>
              JSON.stringify(previous) === JSON.stringify(data.items) ? previous : data.items,
            )
            setNext(data.next)
            setStale(keepFreshList ? false : !!data.stale || !!data.refreshError)
            setError(data.refreshError ?? '')
          }
        }
        if (selected) await save(optionsKey, opts)
      } catch (error) {
        swrPending = false
        const { reader } = latestReader.current
        if (reader) void Effect.runPromise(recheckSourceReader(reader, error))
        if (current()) {
          setStale(true)
          setError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        if (attempted) liveFinished = true
        if (current()) setBusy(false)
      }
    }
    const polling = startPolling(
      Effect.tryPromise({
        try: load,
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
      {
        interval: () => {
          if (
            errorRef.current ||
            issueRef.current?.refreshError ||
            pipelineRef.current?.refreshError
          )
            return 60_000
          if (jiraSourceId) return issueRef.current?.stale ? 2_000 : 30_000
          return swrPending ? 2_000 : 30_000
        },
        onError: (error) => {
          if (!stopped) setError(error.message)
        },
      },
    )
    document.addEventListener('visibilitychange', polling.refresh)
    return () => {
      stopped = true
      requests.current.cancel()
      document.removeEventListener('visibilitychange', polling.refresh)
      void polling.stop()
    }
  }, [
    connected,
    readConnected,
    readerVersion,
    target,
    mode,
    selected,
    state,
    cursor,
    revision,
    initialSelected,
    initialSourceURL,
    readCache,
    optionsKey,
    detailKey,
  ])
  const visibleRows = rows.filter((row) => matchesWorkItem(row, search))
  const changed = async (message: string) => {
    requests.current.cancel()
    setMessage(message)
    setForm(null)
    setConfirm(null)
    // The mutation committed; never hydrate the pre-edit detail on a later visit.
    try {
      if (readCache && selected) await readCache.remove(detailKey)
    } catch {
      setMessage(message + ' Offline details could not be cleared.')
    }
    refreshAll()
    onChanged?.()
  }
  const moreDetail = async () => {
    if (mode === 'pipelines') {
      pipelineSections.jobs.more()
      return
    }
    if (jiraSourceId) {
      discussion.more()
      return
    }
    if (pending.current || busy || !readConnected) return
    const current = requests.current.begin()
    setError('')
    pending.current = true
    setBusy(true)
    try {
      const readGuard = reader ? await Effect.runPromise(sourceReadGuard(reader)) : undefined
      if (!current()) return
      const readRequest = jiraPromiseReader(
        reader?.readCache ?? readCache ?? request,
        reader?.scope ?? detailKey,
        reader?.request ?? request,
      )
      const readTarget = {
        ...(reader ? sourceIdentityInput(reader) : target),
        ...readGuard,
      }
      if (issue?.next) {
        const data = await readRequest(
          base + 'issues/detail',
          {
            ...readTarget,
            id: selected,
            cursor: issue.next,
          },
          forgeIssueDetailSchema,
        )
        if (!current()) return
        if (data.issue.url !== issue.issue.url) throw new Error('This issue source changed.')
        const merged = {
          ...data,
          ...(reader && reader.key !== origin?.key
            ? { destination, issue: { ...data.issue, destination } }
            : {}),
          comments: appendUniqueRows(issue.comments, data.comments),
        }
        setIssue(merged)
        loadedDetailPages.current++
        setStale(stale || !!data.stale)
        setError(data.refreshError ?? '')
        if (readCache)
          await readCache.write(detailKey, { ...merged, loadedPages: loadedDetailPages.current })
      }
    } catch (e) {
      if (reader) void Effect.runPromise(recheckSourceReader(reader, e))
      if (current()) setError(integrationMutationError(e))
    } finally {
      if (current()) {
        pending.current = false
        setBusy(false)
      }
    }
  }
  const detailActions = (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 gap-1.5 text-xs"
        disabled={!readConnected || busy}
        onClick={refreshAll}
      >
        <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} /> {uiText('Refresh')}
      </Button>
      {(issue || pipeline) && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              size="icon"
              className="size-7"
              variant="ghost"
              aria-label={issue ? 'Issue actions' : 'Pipeline actions'}
              disabled={!connected || busy || stale || !options || !!workOptionsError}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
          >
            {issue && (
              <>
                <DropdownMenu.Item
                  className="cursor-default rounded-[var(--radius-sm)] px-3 py-2 text-xs outline-none data-[highlighted]:bg-control-hover"
                  onSelect={() => setForm('edit')}
                >
                  Edit issue
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="cursor-default rounded-[var(--radius-sm)] px-3 py-2 text-xs outline-none data-[highlighted]:bg-control-hover"
                  onSelect={() => setForm('comment')}
                >
                  Comment
                </DropdownMenu.Item>
                {options?.provider === 'jira' && (
                  <DropdownMenu.Item
                    className="cursor-default rounded-[var(--radius-sm)] px-3 py-2 text-xs outline-none data-[highlighted]:bg-control-hover"
                    onSelect={() => setForm('transition')}
                  >
                    Change status
                  </DropdownMenu.Item>
                )}
              </>
            )}
            {pipeline && options?.pipelineActions.includes('run') && (
              <DropdownMenu.Item
                className="cursor-default rounded-[var(--radius-sm)] px-3 py-2 text-xs outline-none data-[highlighted]:bg-control-hover"
                onSelect={() => setForm('run')}
              >
                Run pipeline
              </DropdownMenu.Item>
            )}
            {pipeline &&
              options?.pipelineActions
                .filter((action) => action !== 'run')
                .filter((action) => pipelineActionAllowed(action, pipeline.run.status))
                .map((action) => (
                  <DropdownMenu.Item
                    key={action}
                    className="cursor-default rounded-[var(--radius-sm)] px-3 py-2 text-xs outline-none data-[highlighted]:bg-control-hover data-[disabled]:opacity-40"
                    disabled={
                      (action === 'enable' || action === 'disable') && !pipeline.run.definition
                    }
                    onSelect={() => {
                      setError('')
                      setConfirm(action)
                    }}
                  >
                    {action[0]!.toUpperCase() + action.slice(1)}
                  </DropdownMenu.Item>
                ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      )}
    </>
  )
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {selected &&
        (preview && !onBack ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/35 px-5 py-1.5">
            <span className="min-w-0 truncate text-xs font-medium text-ink-secondary">
              {repositoryName}
            </span>
            <div className="flex shrink-0 items-center gap-1">{detailActions}</div>
          </div>
        ) : (
          <PageHeader
            embedded={preview}
            title={
              <>
                <span className="studio-titlebar-project">{repositoryName}</span>
                <span className="studio-titlebar-divider"> / </span>
                <span className="studio-titlebar-task">
                  {issue?.issue.title ?? pipeline?.run.title ?? selected}
                </span>
              </>
            }
            leading={
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={preview && mode === 'pipelines' ? 'Back to runs' : `Back to ${mode}`}
                onClick={() => (onBack ? onBack() : setSelected(''))}
              >
                <ArrowLeft className="size-4" />
              </Button>
            }
          >
            {detailActions}
          </PageHeader>
        ))}
      <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto ${pane ? 'studio-page-pane' : ''}`}>
        {!selected && collectionHeader}
        <div className={selected ? 'px-5 py-4' : 'mx-auto max-w-5xl px-5 py-4'}>
          {!selected && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="relative min-w-48 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-tertiary" />
                <Input
                  aria-label={`Search ${mode}`}
                  className="h-9 bg-surface-l2 pl-9 text-sm"
                  placeholder={
                    mode === 'issues'
                      ? 'Search issues, people, labels…'
                      : 'Search runs, branches, commits…'
                  }
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              {mode === 'issues' && (
                <ChoicePicker
                  className="h-9 w-auto min-w-36 bg-surface-l2 text-xs"
                  aria-label="Issue state"
                  value={state}
                  onValueChange={(v) => {
                    setState(v)
                    setCursor(undefined)
                  }}
                >
                  <option value="all">All states</option>
                  {options?.issueStates.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </ChoicePicker>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={!readConnected || busy}
                onClick={() => reload((v) => v + 1)}
              >
                <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />{' '}
                {uiText('Refresh')}
              </Button>
              {mode === 'issues' && options?.issues && (
                <Button
                  size="sm"
                  disabled={!connected || busy || stale || !options || !!workOptionsError}
                  onClick={() => setForm('create')}
                >
                  New issue
                </Button>
              )}
              {mode === 'pipelines' && options?.pipelineActions.includes('run') && (
                <Button
                  size="sm"
                  disabled={!connected || busy || stale || !options || !!workOptionsError}
                  onClick={() => setForm('run')}
                >
                  Run pipeline
                </Button>
              )}
            </div>
          )}
          {!selected && (
            <div className="mb-3 flex items-center gap-2 text-xs text-ink-tertiary">
              <span>
                {visibleRows.length}
                {search ? ` of ${rows.length}` : ''} on this page
              </span>
              {search && (
                <Button variant="ghost" size="sm" onClick={() => setSearch('')}>
                  {uiText('Clear search')}
                </Button>
              )}
            </div>
          )}
          <div
            className={
              selected ? 'mx-auto max-w-4xl space-y-2.5 empty:hidden' : 'space-y-2.5 empty:hidden'
            }
          >
            {!connected && (
              <p
                role="status"
                className="mb-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3.5 py-2 text-xs text-ink-secondary"
              >
                {readConnected
                  ? 'Original computer offline · reading through an available source. Changes remain unavailable.'
                  : `Offline · showing loaded ${mode}. Connect to refresh or make changes.`}
              </p>
            )}
            {busy && !(issue || pipeline || rows.length) && (
              <p role="status" className="mb-3 text-xs text-ink-secondary">
                {uiText('Loading…')}
              </p>
            )}
            {error && (
              <div
                role="alert"
                className="mb-3 flex flex-wrap items-center justify-between gap-2 break-words rounded-[var(--radius-control)] border border-status-error/30 bg-status-error/10 px-3.5 py-2 text-xs text-status-error"
              >
                <span className="min-w-0 flex-1 break-words">{error}</span>
                {readConnected && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 px-2 text-xs text-status-error hover:bg-status-error/15"
                    disabled={busy}
                    onClick={refreshAll}
                  >
                    {uiText('Retry')}
                  </Button>
                )}
              </div>
            )}
            {error && selected === initialSelected && initialSourceURL && (
              <a
                data-dovo-external
                href={initialSourceURL}
                target="_blank"
                rel="noreferrer"
                className="mb-3 inline-block text-xs font-medium text-ink-accent underline underline-offset-4"
              >
                Open original source
              </a>
            )}
            {stale && !connected && !!(issue || pipeline || rows.length) && (
              <p className="mb-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3.5 py-2 text-xs text-ink-secondary">
                Showing saved results. Reconnect for live updates.
              </p>
            )}
            {jiraSourceId && workOptionsError && (
              <div
                role="alert"
                className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-status-error/30 bg-status-error/10 px-3.5 py-2 text-xs text-status-error"
              >
                <span>Issue actions: {workOptionsError}</span>
                <Button size="sm" variant="outline" onClick={() => reloadOptions((v) => v + 1)}>
                  Retry actions
                </Button>
              </div>
            )}
            {message && (
              <p
                role="status"
                className="mb-3 rounded-[var(--radius-control)] border border-status-success/25 bg-status-success/10 px-3.5 py-2 text-xs text-status-success"
              >
                {message}
              </p>
            )}
            {!selected && (mode === 'issues' ? options?.issueNotice : options?.pipelineNotice) && (
              <p role="status" className="mb-3 text-xs text-ink-secondary">
                {mode === 'issues' ? options?.issueNotice : options?.pipelineNotice}
              </p>
            )}
          </div>
          {!selected && (
            <div
              className={
                visibleRows.length
                  ? 'overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 divide-y divide-border-hairline'
                  : ''
              }
            >
              {visibleRows.map((row) => (
                <button
                  type="button"
                  key={row.id}
                  className="block w-full min-w-0 px-4 py-3 text-left transition-colors hover:bg-control-hover"
                  onClick={() => setSelected(row.id)}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {'status' in row ? (
                      <PipelineState status={row.status} />
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-ink-secondary">
                        <CircleDot className="size-3.5" />
                        {row.state}
                      </span>
                    )}
                    <span className="font-mono text-xs text-ink-tertiary">
                      {'status' in row ? `Run ${row.number || row.id}` : issueLabel(row.id)}
                    </span>
                    <span className="ml-auto text-xs tabular-nums text-ink-tertiary">
                      {formatDate(row.updatedAt)}
                    </span>
                  </div>
                  <span className="my-1.5 block break-words text-sm font-medium leading-snug text-ink-primary">
                    {row.title}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
                    {'status' in row ? (
                      <>
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <GitBranch className="size-3 shrink-0" />
                          <span className="truncate">{row.ref}</span>
                        </span>
                        <span className="font-mono">{row.sha.slice(0, 8)}</span>
                        <span>{row.actor}</span>
                      </>
                    ) : (
                      <>
                        <span>{row.author}</span>
                        {row.priority && (
                          <span className="rounded border border-border-default bg-surface-l2 px-1.5 py-0.5 text-micro font-medium text-ink-primary">
                            Priority: {row.priority}
                          </span>
                        )}
                        <span className="text-ink-secondary">
                          {(row.assigneeNames ?? row.assignees).length
                            ? `Assigned to ${(row.assigneeNames ?? row.assignees).join(', ')}`
                            : 'Unassigned'}
                        </span>
                        {row.labels.slice(0, 3).map((label) => (
                          <span
                            className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro"
                            key={label}
                          >
                            {label}
                          </span>
                        ))}
                        {row.labels.length > 3 && (
                          <span title={row.labels.slice(3).join(', ')}>
                            +{row.labels.length - 3} labels
                          </span>
                        )}
                      </>
                    )}
                  </span>
                </button>
              ))}
              {!busy && !error && visibleRows.length === 0 && (
                <p className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 py-8 text-center text-sm text-ink-secondary">
                  {search
                    ? 'No matches on this page. Clear the search or load the next page.'
                    : `No ${mode} to show.`}
                </p>
              )}
            </div>
          )}
          {!selected && (
            <div className="mt-4 flex gap-2">
              {cursor && (
                <Button
                  disabled={busy || !readConnected}
                  variant="outline"
                  onClick={() => setCursor(undefined)}
                >
                  First page
                </Button>
              )}
              {next && (
                <Button
                  disabled={busy || !readConnected}
                  variant="outline"
                  onClick={() => setCursor(next)}
                >
                  Next page
                </Button>
              )}
            </div>
          )}
          {issue && selected === issue.issue.id && (
            <IssueDetail
              detail={issue}
              discussionState={jiraSourceId ? discussion : undefined}
              actionsReady={!!options && !workOptionsError}
              options={options}
              preview={preview}
              provider={jiraSourceId ? 'jira' : options?.provider}
              repositoryId={repositoryId}
              jiraSourceId={jiraSourceId}
              connected={connected}
              readConnected={readConnected}
              busy={busy}
              stale={stale}
              notice={options?.issueNotice}
              onQuickUpdate={
                options
                  ? async (patch) => {
                      const payload = issueEditInput(issue.issue, {
                        title: issue.issue.title,
                        body: issue.issue.body,
                        state: patch.state ?? issue.issue.state,
                        ...(options.assignees
                          ? { assignees: patch.assignees ?? issue.issue.assignees }
                          : {}),
                        ...(options.labels ? { labels: patch.labels ?? issue.issue.labels } : {}),
                      })
                      const result = await request(
                        '/api/scm/work/issues/action',
                        {
                          ...target,
                          expectedDestination: issue.issue.destination ?? options.destination,
                          ...decode(forgeIssueActionSchema, payload),
                        },
                        forgeWorkResultSchema,
                      )
                      await changed(result.message)
                    }
                  : undefined
              }
              onEdit={() => setForm('edit')}
              onTransition={() => setForm('transition')}
              onComment={() => setForm('comment')}
              onMore={() => void moreDetail()}
            />
          )}
          {pipeline && repositoryId && selected === pipeline.run.id && (
            <PipelineDetailView
              key={pipeline.run.url}
              detail={pipeline}
              renderComparison={(onInspectJobLog) =>
                githubPipelineComparisonSupported &&
                options?.provider === 'github' &&
                pipelineSignal(pipeline.run.status).tone === 'danger' ? (
                  <PipelineComparison
                    key={JSON.stringify([
                      destination,
                      pipeline.run.url,
                      pipelineRevision(pipeline.run),
                    ])}
                    connected={readConnected && !stale}
                    onInspectJobLog={onInspectJobLog}
                    load={async () => {
                      const guard = reader
                        ? await Effect.runPromise(sourceReadGuard(reader))
                        : undefined
                      return (reader?.request ?? request)(
                        '/api/scm/work/pipelines/compare',
                        {
                          ...(reader ? sourceIdentityInput(reader) : target),
                          ...guard,
                          id: pipeline.run.id,
                          revision: pipelineRevision(pipeline.run),
                          expectedDestination: pipeline.run.destination ?? pipeline.destination,
                        },
                        forgePipelineComparisonSchema,
                      )
                    }}
                  />
                ) : null
              }
              notice={workOptionsError || options?.pipelineNotice}
              repositoryId={repositoryId}
              disabled={busy || stale}
              loading={pipelineSections.jobs.busy || !readConnected}
              jobsReady={pipelineSections.jobs.ready}
              graphReady={pipelineSections.graph.ready}
              jobsStatus={
                <PipelineSectionStatus
                  label="Jobs"
                  state={pipelineSections.jobs}
                  connected={readConnected}
                />
              }
              graphStatus={
                <PipelineSectionStatus
                  label="Workflow"
                  state={pipelineSections.graph}
                  connected={readConnected}
                />
              }
              onRerun={
                options?.pipelineActions.includes('rerun') &&
                pipelineActionAllowed('rerun', pipeline.run.status)
                  ? () => {
                      setError('')
                      setConfirm('rerun')
                    }
                  : undefined
              }
              onMore={() => void moreDetail()}
            />
          )}
          {form && options && (
            <WorkForm
              kind={form}
              repositoryId={repositoryId}
              jiraSourceId={jiraSourceId}
              issue={issue?.issue}
              initialRef={pipeline?.run.ref || branch}
              initialDefinition={pipeline?.run.definition}
              options={options}
              onClose={() => setForm(null)}
              onDone={changed}
            />
          )}
          <Dialog
            open={!!confirm}
            onOpenChange={(open) => {
              if (!open && !pending.current) setConfirm(null)
            }}
          >
            <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
              <DialogHeader className="shrink-0">
                <DialogTitle>{confirm} pipeline?</DialogTitle>
              </DialogHeader>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
                <DialogDescription>
                  {pipeline?.run.title}. This changes the pipeline on its server.
                </DialogDescription>
                {error && (
                  <p role="alert" className="break-words text-sm text-destructive">
                    {error}
                  </p>
                )}
              </div>
              <Button
                className="shrink-0"
                disabled={!connected || busy}
                onClick={() => {
                  if (!confirm || !pipeline || pending.current) return
                  pending.current = true
                  setBusy(true)
                  void request(
                    base + 'pipelines/action',
                    {
                      repositoryId,
                      action: confirm,
                      expectedDestination: confirmationDestination.current,
                      id:
                        confirm === 'enable' || confirm === 'disable'
                          ? pipeline.run.definition
                          : pipeline.run.id,
                    },
                    forgeWorkResultSchema,
                  )
                    .then((r) => changed(r.message))
                    .catch((e) => setError(integrationMutationError(e)))
                    .finally(() => {
                      pending.current = false
                      setBusy(false)
                    })
                }}
              >
                {uiText('Confirm')} {confirm}
              </Button>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  )
}
