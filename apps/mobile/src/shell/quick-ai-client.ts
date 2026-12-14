import {
  createRuntimeClient,
  decode,
  quickAiAnswerSchema,
  quickAiOptionsSchema,
  quickAiRequestSchema,
  resolveRuntimeTarget,
  snapshotSchema,
  type QuickAiModel,
  type QuickAiRequest,
  type RuntimeProfile,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { companionCopy } from './companion-copy'

export const QUICK_AI_PATH = '/api/desktop/quick-ai'
export const QUICK_AI_TIMEOUT_MS = 100000

export type QuickAiOptionsResult =
  | { readonly status: 'ready'; readonly models: QuickAiModel[] }
  | { readonly status: 'unsupported'; readonly message: string }
  | { readonly status: 'no-models'; readonly message: string }

/**
 * Loads Quick AI model options from a paired runtime.
 * Always gates `/api/desktop/quick-ai` behind `snapshot.quickAiSupported === true`
 * so older runtimes fall back cleanly without 404 requests.
 */
export async function fetchQuickAiOptions(
  profile: RuntimeProfile,
  options?: {
    readonly cachedSnapshot?: RuntimeSnapshot | null
    readonly verifySnapshot?: boolean
    readonly signal?: AbortSignal
  },
): Promise<QuickAiOptionsResult> {
  const client = createRuntimeClient(profile.connection)
  const shouldVerifySnapshot = options?.verifySnapshot || !options?.cachedSnapshot
  const snapshot = shouldVerifySnapshot
    ? await client.request('/api/snapshot?scope=overview', undefined, snapshotSchema, {
        method: 'GET',
        signal: options?.signal,
      })
    : options.cachedSnapshot

  if (!snapshot || snapshot.quickAiSupported !== true) {
    return { status: 'unsupported', message: companionCopy.olderRuntimeFallback }
  }

  const result = await client.request(QUICK_AI_PATH, undefined, quickAiOptionsSchema, {
    method: 'GET',
    signal: options?.signal,
  })
  if (!result.models.length) {
    return { status: 'no-models', message: companionCopy.noModelsConfigured }
  }
  return { status: 'ready', models: result.models }
}

/**
 * Sends a single non-streaming Quick AI request to `POST /api/desktop/quick-ai`.
 * Verifies that the profile still exists in the current registry before sending.
 */
export async function requestQuickAiAnswer(
  profile: RuntimeProfile,
  latestProfiles: readonly RuntimeProfile[],
  request: QuickAiRequest,
  signal?: AbortSignal,
): Promise<string> {
  const target = resolveRuntimeTarget(latestProfiles, profile)
  if (!target) throw new Error(companionCopy.connectionChanged)
  const validated = decode(quickAiRequestSchema, request)
  signal?.throwIfAborted()
  const { answer } = await createRuntimeClient(target.connection).request(
    QUICK_AI_PATH,
    validated,
    quickAiAnswerSchema,
    {
      method: 'POST',
      signal,
      timeoutMs: QUICK_AI_TIMEOUT_MS,
    },
  )
  return answer
}
