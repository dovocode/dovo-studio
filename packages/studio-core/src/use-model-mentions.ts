import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import {
  composerModelReference,
  matchedModelMentionReasoningLevels,
  modelMentionQueryWords,
  modelMentionLabel,
  modelMentionLimit,
  modelMentionWithReasoning,
  matchingModelMentions,
  modelMentionsSchema,
  parseModelMention,
  type Agent,
  type HarnessBrandTarget,
  type HarnessIconProvider,
  type ModelMention,
  type ModelMentionReasoningLevel,
  type RuntimeConnection,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { readAppPreferences, updateAppPreferences } from './preferences'

const FRESH_TTL_MS = 60_000
const PARTIAL_TTL_MS = 10_000
const DEBOUNCE_MS = 75
const MAX_SCOPES = 16
const MAX_QUERIES_PER_SCOPE = 64

type ModelMentionResponse = typeof modelMentionsSchema.Type

export type ModelMentionLookupResult = {
  status: 'idle' | 'hit' | 'miss'
  models: ModelMention[]
  unavailable: string[]
}

export type ModelMentionScopeInput = {
  activeRuntimeId?: string | null
  connection?: RuntimeConnection | null
  snapshot?: Pick<
    RuntimeSnapshot,
    'runtimeId' | 'runtimeInstanceId' | 'catalogGenerations' | 'acpInstallations'
  > | null
  taskId: string
  repositoryId?: string
  agents?: readonly (Pick<Agent, 'id' | 'name'> &
    HarnessBrandTarget &
    Partial<Pick<Agent, 'configDirectory' | 'env' | 'envSecrets' | 'model'>>)[]
}

export type ModelMentionRequester = (
  path: '/api/agents/model-mentions',
  input: { taskId: string; query: string; progressive?: boolean },
  schema: typeof modelMentionsSchema,
) => Promise<ModelMentionResponse>

type CacheEntry = {
  words: string[]
  models: ModelMention[]
  unavailable: string[]
  complete: boolean
  pending: boolean
  expiresAt: number
}

type ScopeBucket = {
  entries: Map<string, CacheEntry>
  inFlight: Map<string, { words: string[]; promise: Promise<ModelMentionResponse> }>
}

const IDLE_LOOKUP: ModelMentionLookupResult = { status: 'idle', models: [], unavailable: [] }

export function isModelMentionQueryRefinement(
  parentWords: readonly string[],
  childWords: readonly string[],
): boolean {
  return (
    parentWords.length > 0 &&
    childWords.length > 0 &&
    parentWords.every((parent) => childWords.some((child) => child.startsWith(parent)))
  )
}

function sortedEntries<T>(record: Readonly<Record<string, T>> | undefined) {
  return record ? Object.entries(record).sort(([a], [b]) => a.localeCompare(b)) : []
}

/** Hash runtime, generation, and agent scope so tokens/secrets never sit in plain keys. */
export function modelMentionScopeKey(input: ModelMentionScopeInput): string {
  const installations = [...(input.snapshot?.acpInstallations ?? [])]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((item) => [item.id, item.name, item.version, item.installedAt, !!item.needsRepair])
  const agents = [...(input.agents ?? [])]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((agent) => [
      agent.id,
      agent.name,
      agent.provider,
      agent.acpInstallationId ?? '',
      agent.endpoint ?? '',
      agent.executablePath ?? '',
      agent.configDirectory ?? '',
      agent.args ?? [],
      sortedEntries(agent.env),
      sortedEntries(agent.envSecrets),
    ])
  const payload = [
    'model-mentions-v1',
    input.activeRuntimeId ?? '',
    input.snapshot?.runtimeId ?? '',
    input.snapshot?.runtimeInstanceId ?? '',
    input.connection?.runtimeId ?? '',
    input.connection?.address ?? '',
    input.connection?.token ?? '',
    sortedEntries(input.snapshot?.catalogGenerations),
    installations,
    input.repositoryId !== undefined ? ['repo', input.repositoryId] : ['task', input.taskId],
    agents,
  ]
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(payload))))
}

export type ModelMentionSuggestion = {
  kind: 'model'
  name: string
  value: string
  detail: string
  iconProvider?: HarnessIconProvider
  reasoning?: string
  reasoningLevels?: readonly ModelMentionReasoningLevel[]
  defaultReasoning?: string
}

export function modelMentionSuggestion(
  model: ModelMention,
  agents: readonly (Pick<Agent, 'id'> & HarnessBrandTarget)[],
  options: { reasoningSupported?: boolean; reasoning?: string } = {},
): ModelMentionSuggestion {
  const reasoning = options.reasoningSupported ? options.reasoning : undefined
  const value = reasoning ? modelMentionWithReasoning(model.reference, reasoning) : model.reference
  const baseName = modelMentionLabel({
    reference: model.reference,
    model: model.model,
    name: model.name,
    provider: model.provider,
  })
  const name = reasoning
    ? modelMentionLabel({
        reference: value,
        model: model.model,
        name: model.name,
        provider: model.provider,
        reasoning,
        reasoningLevels: model.reasoningLevels,
      })
    : baseName
  return {
    kind: 'model',
    name,
    value,
    detail: baseName.toLowerCase().endsWith(model.model.toLowerCase()) ? '' : model.model,
    iconProvider: composerModelReference(model.reference, agents)?.provider,
    ...(reasoning ? { reasoning } : {}),
    ...(!reasoning && options.reasoningSupported && model.reasoningLevels?.length
      ? {
          reasoningLevels: model.reasoningLevels,
          ...(model.defaultReasoning ? { defaultReasoning: model.defaultReasoning } : {}),
        }
      : {}),
  }
}

export function canonicalModelMentionKey(reference: string): string {
  const parsed = parseModelMention(reference)
  return parsed ? modelMentionWithReasoning(reference, undefined) : reference
}

export function getStickyModelReasoning(
  reference: string,
  stickyMap?: Readonly<Record<string, string>>,
): string | undefined {
  const map = stickyMap ?? readAppPreferences().modelMentionStickyReasoning
  const value = map[canonicalModelMentionKey(reference)]
  return typeof value === 'string' && value.trim() ? value : undefined
}

export function rememberModelMentionReasoning(reference: string, reasoning: string): void {
  const key = canonicalModelMentionKey(reference)
  const trimmed = reasoning.trim()
  if (!key || !trimmed) return
  updateAppPreferences((current) => {
    const entries = Object.entries(current.modelMentionStickyReasoning).filter(
      ([existingKey]) => existingKey !== key,
    )
    entries.push([key, trimmed])
    if (entries.length > 100) entries.splice(0, entries.length - 100)
    return { modelMentionStickyReasoning: Object.fromEntries(entries) }
  })
}

export function resolvePreferredModelReasoning(
  model: Pick<ModelMention, 'reference' | 'defaultReasoning' | 'reasoningLevels'>,
  stickyMap?: Readonly<Record<string, string>>,
): { reasoning?: string; source: 'sticky' | 'default' | 'first' | 'none' } {
  const levels = model.reasoningLevels ?? []
  if (!levels.length) return { source: 'none' }
  const sticky = getStickyModelReasoning(model.reference, stickyMap)
  if (sticky && levels.some((level) => level.id === sticky)) {
    return { reasoning: sticky, source: 'sticky' }
  }
  if (model.defaultReasoning && levels.some((level) => level.id === model.defaultReasoning)) {
    return { reasoning: model.defaultReasoning, source: 'default' }
  }
  return { reasoning: levels[0]?.id, source: 'first' }
}

export function modelMentionSuggestions(
  models: readonly ModelMention[],
  agents: readonly (Pick<Agent, 'id'> & HarnessBrandTarget)[],
  options: { query?: string; reasoningSupported?: boolean } = {},
): ModelMentionSuggestion[] {
  const reasoningSupported = options.reasoningSupported === true
  const query = options.query ?? ''
  const trailingColon = /:$/.test(query.trim())
  const expandAllLevelsOnColon = trailingColon && models.length === 1
  const items: ModelMentionSuggestion[] = []
  for (const model of models) {
    const matchedLevels =
      reasoningSupported && query ? matchedModelMentionReasoningLevels(model, query) : []
    if (matchedLevels.length > 0 && (!trailingColon || expandAllLevelsOnColon)) {
      for (const level of matchedLevels) {
        items.push(
          modelMentionSuggestion(model, agents, {
            reasoningSupported: true,
            reasoning: level.id,
          }),
        )
        if (items.length >= modelMentionLimit) return items
      }
      continue
    }
    items.push(modelMentionSuggestion(model, agents, { reasoningSupported }))
    if (items.length >= modelMentionLimit) return items
  }
  return items
}

export class ModelMentionCache {
  private readonly scopes = new Map<string, ScopeBucket>()
  private readonly listeners = new Set<() => void>()
  private version = 0

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion = () => this.version

  private notify() {
    this.version += 1
    for (const listener of this.listeners) listener()
  }

  private touchScope(scopeKey: string): ScopeBucket {
    const existing = this.scopes.get(scopeKey)
    if (existing) {
      this.scopes.delete(scopeKey)
      this.scopes.set(scopeKey, existing)
      return existing
    }
    const created: ScopeBucket = { entries: new Map(), inFlight: new Map() }
    this.scopes.set(scopeKey, created)
    while (this.scopes.size > MAX_SCOPES) {
      const oldest = this.scopes.keys().next().value
      if (oldest === undefined || oldest === scopeKey) break
      this.scopes.delete(oldest)
    }
    return created
  }

  private save(
    bucket: ScopeBucket,
    normalized: string,
    words: string[],
    response: ModelMentionResponse,
    pending: boolean,
    now: number,
  ) {
    const ttl = pending || response.unavailable.length ? PARTIAL_TTL_MS : FRESH_TTL_MS
    bucket.entries.delete(normalized)
    bucket.entries.set(normalized, {
      words,
      models: response.models,
      unavailable: response.unavailable,
      complete: !pending && response.models.length < modelMentionLimit,
      pending,
      expiresAt: now + ttl,
    })
    while (bucket.entries.size > MAX_QUERIES_PER_SCOPE) {
      const oldest = bucket.entries.keys().next().value
      if (oldest === undefined || oldest === normalized) break
      bucket.entries.delete(oldest)
    }
  }

  peek(scopeKey: string, query: string, now = Date.now()): ModelMentionLookupResult {
    const words = modelMentionQueryWords(query)
    if (!scopeKey || !words.length) return IDLE_LOOKUP
    const bucket = this.scopes.get(scopeKey)
    if (!bucket) return { status: 'miss', models: [], unavailable: [] }

    const normalized = words.join(' ')
    const exact = bucket.entries.get(normalized)
    if (exact && !exact.pending && exact.expiresAt > now) {
      return { status: 'hit', models: exact.models, unavailable: exact.unavailable }
    }

    for (const entry of bucket.entries.values()) {
      if (entry.expiresAt <= now || entry.pending || !entry.complete) continue
      if (isModelMentionQueryRefinement(entry.words, words)) {
        return {
          status: 'hit',
          models: matchingModelMentions(entry.models, query),
          unavailable: entry.unavailable,
        }
      }
    }

    if (exact && exact.pending && exact.expiresAt > now) {
      return { status: 'miss', models: exact.models, unavailable: exact.unavailable }
    }

    const pooled = new Map<string, ModelMention>()
    for (const entry of bucket.entries.values()) {
      if (entry.expiresAt <= now) continue
      for (const model of entry.models) {
        if (!pooled.has(model.reference)) pooled.set(model.reference, model)
      }
    }
    return {
      status: 'miss',
      models: pooled.size ? matchingModelMentions([...pooled.values()], query) : [],
      unavailable: [],
    }
  }

  coveringInFlight(scopeKey: string, query: string): Promise<ModelMentionResponse> | undefined {
    const words = modelMentionQueryWords(query)
    if (!scopeKey || !words.length) return undefined
    const bucket = this.scopes.get(scopeKey)
    if (!bucket) return undefined
    const exact = bucket.inFlight.get(words.join(' '))
    if (exact) return exact.promise
    for (const entry of bucket.inFlight.values()) {
      if (isModelMentionQueryRefinement(entry.words, words)) return entry.promise
    }
    return undefined
  }

  load(
    scopeKey: string,
    query: string,
    fetcher: (progressive: boolean) => Promise<ModelMentionResponse>,
    options: { progressive?: boolean; shouldContinue?: () => boolean; now?: () => number } = {},
  ): Promise<ModelMentionResponse> {
    const words = modelMentionQueryWords(query)
    if (!scopeKey || !words.length) return Promise.resolve({ models: [], unavailable: [] })
    const normalized = words.join(' ')
    const bucket = this.touchScope(scopeKey)
    const existing = bucket.inFlight.get(normalized)
    if (existing) return existing.promise

    const now = options.now ?? (() => Date.now())
    const run = async (): Promise<ModelMentionResponse> => {
      const first = await fetcher(!!options.progressive)
      if (!options.progressive || !first.pending) {
        this.save(bucket, normalized, words, first, false, now())
        return first
      }
      if (options.shouldContinue && !options.shouldContinue()) return first
      this.save(bucket, normalized, words, first, true, now())
      this.notify()
      try {
        const final = await fetcher(false)
        this.save(bucket, normalized, words, final, false, now())
        return final
      } catch (cause) {
        bucket.entries.delete(normalized)
        throw cause
      }
    }

    const promise = run().finally(() => {
      bucket.inFlight.delete(normalized)
      this.notify()
    })
    bucket.inFlight.set(normalized, { words, promise })
    return promise
  }
}

const cache = new ModelMentionCache()
const inactiveSubscribe = () => () => {}

export function useModelMentions({
  enabled,
  progressive = false,
  scopeKey,
  taskId,
  query,
  request,
}: {
  enabled: boolean
  progressive?: boolean
  scopeKey: string
  taskId: string
  query: string | undefined
  request: ModelMentionRequester
}): {
  models: ModelMention[]
  loading: boolean
  error: string
} {
  const normalizedQuery = query ? modelMentionQueryWords(query).join(' ') : ''
  const active = enabled && !!scopeKey && !!query && normalizedQuery.length > 0
  const lookupKey = active ? `${scopeKey}:${normalizedQuery}` : ''
  const version = useSyncExternalStore(
    active ? cache.subscribe : inactiveSubscribe,
    cache.getVersion,
    cache.getVersion,
  )
  const [errorState, setErrorState] = useState<{ key: string; message: string }>()
  const [followUpTick, setFollowUpTick] = useState(0)
  const activeScopeRef = useRef('')
  useLayoutEffect(() => {
    activeScopeRef.current = active ? scopeKey : ''
    return () => {
      activeScopeRef.current = ''
    }
  }, [active, scopeKey])

  const lookup = useMemo(
    () => (active && query ? cache.peek(scopeKey, query) : IDLE_LOOKUP),
    [active, scopeKey, query, version],
  )
  const hasFailedCurrent = errorState?.key === lookupKey

  useEffect(() => {
    if (!active || !query) {
      setErrorState(undefined)
      return
    }
    if (errorState && !hasFailedCurrent) setErrorState(undefined)
    if (lookup.status === 'hit' || hasFailedCurrent) return

    let stopped = false
    const inFlight = cache.coveringInFlight(scopeKey, query)
    if (inFlight) {
      void inFlight.then(
        () => {
          if (stopped) return
          setErrorState((prev) => (prev?.key === lookupKey ? undefined : prev))
          if (cache.peek(scopeKey, query).status === 'miss') {
            setFollowUpTick((value) => value + 1)
          }
        },
        (cause: unknown) => {
          if (!stopped) setErrorState({ key: lookupKey, message: String(cause) })
        },
      )
      return () => {
        stopped = true
      }
    }

    // Bind both progressive and final follow-up requests to the originating connection.
    const timer = setTimeout(() => {
      if (stopped) return
      void cache
        .load(
          scopeKey,
          query,
          (useProgressive) =>
            request(
              '/api/agents/model-mentions',
              useProgressive ? { taskId, query, progressive: true } : { taskId, query },
              modelMentionsSchema,
            ),
          { progressive, shouldContinue: () => activeScopeRef.current === scopeKey },
        )
        .then(
          () => {
            if (!stopped) setErrorState((prev) => (prev?.key === lookupKey ? undefined : prev))
          },
          (cause: unknown) => {
            if (!stopped) setErrorState({ key: lookupKey, message: String(cause) })
          },
        )
    }, DEBOUNCE_MS)

    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [
    active,
    followUpTick,
    hasFailedCurrent,
    lookup.status,
    lookupKey,
    progressive,
    query,
    request,
    scopeKey,
    taskId,
  ])

  if (!active) return { models: [], loading: false, error: '' }
  if (hasFailedCurrent) return { models: [], loading: false, error: errorState.message }
  return {
    models: lookup.models,
    loading: lookup.status === 'miss',
    error: lookup.unavailable.length ? `Models unavailable: ${lookup.unavailable.join(', ')}` : '',
  }
}
