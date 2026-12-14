import { quickAiTextLimit } from '@dovo/protocol'
import type { QuickAiSeed } from './quick-ai-session'

export const QUICK_AI_DEEP_LINK = 'dovo://quick-ai'
export const LAUNCHER_SEARCH_DEEP_LINK = 'dovo://search'
export const TASK_LAUNCH_DEEP_LINK = 'dovo://launch'

export const QUICK_ACTION_IDS = {
  quickAi: 'dovo.quick-ai',
  search: 'dovo.search',
  launch: 'dovo.launch',
} as const

export type QuickActionId = (typeof QUICK_ACTION_IDS)[keyof typeof QUICK_ACTION_IDS]

export const LAUNCHER_SEARCH_QUERY_LIMIT = 500

export type CompanionLauncherMode = 'search' | 'ai'

export type CompanionLauncherTarget =
  | CompanionLauncherMode
  | {
      readonly mode: CompanionLauncherMode
      readonly query?: string
      readonly question?: string
      readonly context?: string
      readonly runtimeId?: string
    }

export type CompanionOpenRequest = {
  readonly id: number
  readonly mode: CompanionLauncherMode
  readonly query?: string
  readonly seed?: QuickAiSeed
}

export type QuickActionResolution =
  | { readonly kind: 'route'; readonly href: '/launch' }
  | { readonly kind: 'launcher'; readonly target: CompanionLauncherTarget }

function clampOptionalText(value: string | null | undefined, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.slice(0, limit)
}

function normalizeDeepLink(rawPath: string): URL | null {
  const path = rawPath.trim()
  if (!path) return null
  if (path.startsWith('dovo://')) {
    try {
      return new URL(path)
    } catch {
      return null
    }
  }
  if (path.startsWith('/')) {
    try {
      return new URL(`dovo:/${path}`)
    } catch {
      return null
    }
  }
  return null
}

function matchesTargetPath(url: URL, name: 'quick-ai' | 'search'): boolean {
  if (url.protocol !== 'dovo:') return false
  const hostMatch = url.hostname === name && (url.pathname === '' || url.pathname === '/')
  const pathMatch =
    url.hostname === '' && (url.pathname === `/${name}` || url.pathname === `/${name}/`)
  return hostMatch || pathMatch
}

/**
 * Parses `dovo://quick-ai` and `dovo://search` (and their relative Expo Router paths).
 * Prefills editable inputs only; never carries or honors any auto-submit parameter.
 */
export function parseCompanionDeepLink(rawPath: string): CompanionLauncherTarget | null {
  const url = normalizeDeepLink(rawPath)
  if (!url) return null

  if (matchesTargetPath(url, 'quick-ai')) {
    const question = clampOptionalText(
      url.searchParams.get('question') ?? url.searchParams.get('text') ?? url.searchParams.get('q'),
      quickAiTextLimit,
    )
    const context = clampOptionalText(url.searchParams.get('context'), quickAiTextLimit)
    const runtimeId = clampOptionalText(url.searchParams.get('runtimeId'), 200)
    if (!question && !context && !runtimeId) return { mode: 'ai' }
    return {
      mode: 'ai',
      ...(question ? { question } : {}),
      ...(context ? { context } : {}),
      ...(runtimeId ? { runtimeId } : {}),
    }
  }

  if (matchesTargetPath(url, 'search')) {
    const query = clampOptionalText(
      url.searchParams.get('query') ?? url.searchParams.get('q') ?? url.searchParams.get('text'),
      LAUNCHER_SEARCH_QUERY_LIMIT,
    )
    return query ? { mode: 'search', query } : { mode: 'search' }
  }

  return null
}

export function buildQuickAiDeepLink(params?: {
  readonly question?: string
  readonly context?: string
  readonly runtimeId?: string
}): string {
  const query = new URLSearchParams()
  const question = clampOptionalText(params?.question, quickAiTextLimit)
  const context = clampOptionalText(params?.context, quickAiTextLimit)
  const runtimeId = clampOptionalText(params?.runtimeId, 200)
  if (question) query.set('question', question)
  if (context) query.set('context', context)
  if (runtimeId) query.set('runtimeId', runtimeId)
  const encoded = query.toString()
  return encoded ? `${QUICK_AI_DEEP_LINK}?${encoded}` : QUICK_AI_DEEP_LINK
}

export function buildLauncherSearchDeepLink(params?: { readonly query?: string }): string {
  const query = clampOptionalText(params?.query, LAUNCHER_SEARCH_QUERY_LIMIT)
  if (!query) return LAUNCHER_SEARCH_DEEP_LINK
  return `${LAUNCHER_SEARCH_DEEP_LINK}?${new URLSearchParams({ query })}`
}

export function resolveQuickActionTarget(
  actionId: string | undefined,
): QuickActionResolution | null {
  switch (actionId) {
    case QUICK_ACTION_IDS.launch:
      return { kind: 'route', href: '/launch' }
    case QUICK_ACTION_IDS.quickAi:
      return { kind: 'launcher', target: { mode: 'ai' } }
    case QUICK_ACTION_IDS.search:
      return { kind: 'launcher', target: { mode: 'search' } }
    default:
      return null
  }
}

export function normalizeCompanionOpenRequest(
  target: CompanionLauncherTarget | undefined,
  id: number,
): CompanionOpenRequest {
  if (!target || target === 'search') return { id, mode: 'search' }
  if (target === 'ai') return { id, mode: 'ai' }
  const query = clampOptionalText(target.query, LAUNCHER_SEARCH_QUERY_LIMIT)
  const question = clampOptionalText(target.question, quickAiTextLimit)
  const context = clampOptionalText(target.context, quickAiTextLimit)
  const runtimeId = clampOptionalText(target.runtimeId, 200)
  return {
    id,
    mode: target.mode,
    ...(query ? { query } : {}),
    ...(question || context || runtimeId
      ? {
          seed: {
            ...(question ? { question } : {}),
            ...(context ? { context } : {}),
            ...(runtimeId ? { runtimeId } : {}),
          },
        }
      : {}),
  }
}

function requestFingerprint(request: CompanionOpenRequest): string {
  return JSON.stringify({
    mode: request.mode,
    query: request.query ?? '',
    question: request.seed?.question ?? '',
    context: request.seed?.context ?? '',
    runtimeId: request.seed?.runtimeId ?? '',
  })
}

export function createCompanionOpenChannel(options?: {
  readonly dedupeWindowMs?: number
  readonly now?: () => number
}) {
  const dedupeWindowMs = options?.dedupeWindowMs ?? 500
  const now = options?.now ?? Date.now
  const listeners = new Set<(request: CompanionOpenRequest) => void>()
  let nextId = 1
  let pending: CompanionOpenRequest | null = null
  let lastFingerprint = ''
  let lastTimestamp = -Infinity

  return {
    open(target?: CompanionLauncherTarget): CompanionOpenRequest | null {
      const request = normalizeCompanionOpenRequest(target, nextId)
      const fingerprint = requestFingerprint(request)
      const timestamp = now()
      if (fingerprint === lastFingerprint && timestamp - lastTimestamp < dedupeWindowMs) {
        return null
      }
      nextId += 1
      lastFingerprint = fingerprint
      lastTimestamp = timestamp
      if (listeners.size === 0) {
        pending = request
        return request
      }
      for (const listener of listeners) listener(request)
      return request
    },
    subscribe(listener: (request: CompanionOpenRequest) => void): () => void {
      listeners.add(listener)
      if (pending) {
        const queued = pending
        pending = null
        listener(queued)
      }
      return () => {
        listeners.delete(listener)
      }
    },
    clearDedupe() {
      lastFingerprint = ''
      lastTimestamp = -Infinity
    },
    reset() {
      listeners.clear()
      pending = null
      lastFingerprint = ''
      lastTimestamp = -Infinity
    },
  }
}
