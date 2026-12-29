import {
  failRuntimeStreamingRoute,
  invalidateRuntimeRoute,
  refreshTimedOutRuntimeRoute,
  resolveRuntimeEndpoint,
  runtimeNetworkSignal,
  runtimeTransportAddress,
} from '../runtime/connection/routes.js'
import {
  isPeerAddress,
  resolvePeerTransport,
  PEER_CONNECTION_ERROR,
} from '../runtime/connection/peer.js'
import { Data, Effect, Result, Exit, Schedule, Schema } from 'effect'
import { decodeResult, ResponseValidationError, type ValidationError } from './schema.js'
import type { RuntimeConnection } from '../runtime/connection/runtime.js'
import { runtimeRequestTimeout } from './request-timeout.js'
import { runtimeUrl } from './runtime-url.js'
import { clientRequestCategory, recordClientAction } from './client-diagnostics.js'
export { runtimeRequestTimeout } from './request-timeout.js'
import { snapshotResponseCache } from '../runtime/cache/snapshot-memory-cache.js'
export { clearRuntimeRequestCache } from '../runtime/cache/snapshot-memory-cache.js'

export class RuntimeRequestError extends Data.TaggedError('RuntimeRequestError')<{
  readonly kind: 'connection' | 'timeout' | 'response' | 'request'
  readonly message: string
  readonly cause?: unknown
  readonly issues?: readonly { path: string; code: string; message: string }[]
  readonly status?: number
  readonly mutationRejected?: true
  readonly blockingTaskId?: string
  readonly mutationRetired?: true
}> {}

class RuntimeNetworkChangedError extends RuntimeRequestError {
  constructor() {
    super({ kind: 'connection', message: 'The network changed. Reconnect and try again.' })
  }
}

const snapshotTags = new WeakMap<object, string>()
export function getRuntimeSnapshotTag(snapshot: object) {
  return snapshotTags.get(snapshot)
}
export function setRuntimeSnapshotTag(value: object, tag: string) {
  rememberSnapshotTag(value, tag)
}
export function copyRuntimeSnapshotTag(source: object, target: object) {
  rememberSnapshotTag(target, getRuntimeSnapshotTag(source))
}
function rememberSnapshotTag(value: unknown, tag: string | null | undefined) {
  if (tag && value && typeof value === 'object') snapshotTags.set(value, tag)
}
// Proxies and VPN gateways (Tailscale, NetBird) report a briefly unreachable host this way.
const transientStatuses = new Set([502, 503, 504])
const isTransient = (error: RuntimeRequestError | ValidationError) =>
  error instanceof RuntimeRequestError &&
  !(error instanceof RuntimeNetworkChangedError) &&
  (error.kind === 'connection' ||
    (error.status !== undefined && transientStatuses.has(error.status)))
// Wi-Fi roaming and reused keep-alive sockets drop single requests. Two quick retries
// absorb that blip instead of reporting a healthy host as offline or failing a message.
const readRetry = {
  schedule: Schedule.exponential(150).pipe(Schedule.jittered),
  times: 2,
  while: isTransient,
}

// The runtime deduplicates these by client message ID, so a replay cannot post twice.
const idempotentPaths = new Set(['/api/tasks/message', '/api/tasks/steer'])

// These POST endpoints only read state. Keep the list explicit: adding an action,
// task creation or provider write here could replay a side effect after a lost response.
const postReadPaths = new Set([
  '/api/attachments/upload-receipt',
  '/api/tasks/commits/read',
  '/api/tasks/queue-templates/list',
  '/api/tasks/message-observations',
  '/api/tasks/commits/changes',
  '/api/tasks/commits/file-preview',
  '/api/tasks/files/directory',
  '/api/tasks/files/search-content',
  '/api/tasks/files/search-paths',
  '/api/dashboards/list',
  '/api/dashboards/session',
  '/api/terminals/workspace/files',
  '/api/terminals/workspace/read',
  '/api/terminals/workspace/changes',
  '/api/scm/source/identity',
  '/api/agents/models/cached',
  '/api/scm/pulls',
  '/api/scm/pulls/overview',
  '/api/scm/pulls/detail',
  '/api/scm/pulls/compare-revisions',
  '/api/scm/pulls/options/read',
  '/api/scm/work/options',
  '/api/scm/work/issues/list',
  '/api/scm/work/issues/detail',
  '/api/scm/work/pipelines/list',
  '/api/scm/work/pipelines/detail',
  '/api/scm/work/pipelines/compare',
  '/api/scm/work/pipelines/definitions',
  '/api/scm/jira/projects/read',
  '/api/scm/connections/read',
  '/api/scm/connections/github/read',
  '/api/scm/cli-profiles/read',
  '/api/scm/repositories/forge/read',
  '/api/scm/repositories/forge/inspect',
  '/api/scm/repositories/github/read',
  '/api/scm/repositories/github/owners',
  '/api/scm/repositories/git-status',
  '/api/scm/directories/read',
  '/api/scm/open-targets',
  '/api/scm/instructions/read',
  '/api/scm/instructions/preview',
  '/api/scm/worktrees/read',
  '/api/scm/worktrees/choices',
  '/api/scm/action-state',
  '/api/scm/inspect',
  '/api/scm/changes',
  '/api/scm/file-preview',
  '/api/scm/branches',
  '/api/scm/branch-changes',
])
async function readPreviews(response: Response, notify: (text: string) => void) {
  if (!response.body) throw new Error('Empty answer stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let end = buffer.indexOf('\n')
      while (end >= 0) {
        const item: unknown = JSON.parse(buffer.slice(0, end))
        if (
          !item ||
          typeof item !== 'object' ||
          !('preview' in item) ||
          typeof item.preview !== 'string' ||
          item.preview.length > 16000
        )
          throw new Error('Invalid answer preview.')
        notify(item.preview)
        buffer = buffer.slice(end + 1)
        end = buffer.indexOf('\n')
      }
      if (buffer.length > 128 * 1024) throw new Error('Answer is too large.')
      if (done) return buffer
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
export type RuntimeRequestOptions = {
  onAnswerPreview?: (text: string) => void
  mutationId?: string
  route?: 'http' | 'stream'
  /** Persist receipt ownership before a mutation can reach the transport. */
  beforeMutation?: (token: string | undefined) => Effect.Effect<void, RuntimeRequestError>
  /** Receipts belong to the device credential that dispatched the original write. */
  receiptToken?: string
}

// A ticket's socket must use the transport that issued it, even if a background
// route check selects LAN while its response is in flight. Weak keys retain no tickets.
const responseAddresses = new WeakMap<object, string>()
export const runtimeResponseAddress = (value: object) => responseAddresses.get(value)
const responseTimes = new WeakMap<object, number>()
/** The computer's own clock when it answered, for comparing its timestamps without clock skew.
 * Undefined when the answer had no readable `Date` header. */
export const runtimeResponseTime = (value: object) => responseTimes.get(value)
function rememberResponseTime(value: unknown, response: Response) {
  const answeredAt = Date.parse(response.headers.get('date') ?? '')
  if (typeof value === 'object' && value !== null && Number.isFinite(answeredAt))
    responseTimes.set(value, answeredAt)
}

/** A single request; interruption aborts both the fetch and response body read.
 * GET and allowlisted POST reads and ID-deduplicated sends retry within the same deadline;
 * other mutations never retry. */
export function runtimeRequestEffect<T extends Schema.Codec<unknown, unknown>>(
  connection: RuntimeConnection | null,
  address: string,
  path: string,
  input: unknown,
  schema: T,
  method = 'POST',
  timeoutMs?: number,
  options?: RuntimeRequestOptions,
): Effect.Effect<T['Type'], RuntimeRequestError | ValidationError> {
  return Effect.suspend(() => {
    const started = Date.now()
    const category = clientRequestCategory(path)
    recordClientAction('request-start', category)
    return runtimeRequestTransportEffect(
      connection,
      address,
      path,
      input,
      schema,
      method,
      timeoutMs,
      options,
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() =>
          recordClientAction('request-complete', category, { durationMs: Date.now() - started }),
        ),
      ),
      Effect.tapError((error) =>
        Effect.sync(() =>
          recordClientAction('request-failed', category, {
            durationMs: Date.now() - started,
            ...(error instanceof RuntimeRequestError ? { status: error.status } : {}),
          }),
        ),
      ),
    )
  })
}

function runtimeRequestTransportEffect<T extends Schema.Codec<unknown, unknown>>(
  connection: RuntimeConnection | null,
  address: string,
  path: string,
  input: unknown,
  schema: T,
  method = 'POST',
  timeoutMs?: number,
  options?: RuntimeRequestOptions,
): Effect.Effect<T['Type'], RuntimeRequestError | ValidationError> {
  return Effect.gen(function* () {
    const target = yield* Effect.try({
      try: () => runtimeUrl(address, path),
      catch: (cause) =>
        new RuntimeRequestError({ kind: 'request', message: 'Invalid runtime address.', cause }),
    })
    const body = yield* Effect.try({
      try: () => (input === undefined ? undefined : JSON.stringify(input)),
      catch: (cause) =>
        new RuntimeRequestError({
          kind: 'request',
          message: 'Cannot encode runtime request.',
          cause,
        }),
    })
    if (body !== undefined && ['GET', 'HEAD'].includes(method.toUpperCase()))
      return yield* Effect.fail(
        new RuntimeRequestError({
          kind: 'request',
          message: `Runtime ${method.toUpperCase()} requests cannot include a body.`,
        }),
      )
    const decodeResponse = (value: unknown) =>
      Effect.suspend(() => {
        const result = decodeResult(schema, value)
        if (result.success) return Effect.succeed(result.data)
        const { cause, issues } = result.error
        return Effect.fail(new ResponseValidationError({ cause, issues }))
      })
    const parseJson = (text: string) =>
      Effect.try({
        try: (): unknown => JSON.parse(text),
        catch: (cause) =>
          new RuntimeRequestError({
            kind: 'response',
            message: 'Runtime returned invalid JSON.',
            cause,
          }),
      })
    // A receipt belongs to the device credential used for its first send. Retrying the
    // same action through a fallback credential would create a second receipt namespace.
    let mutationEndpoint: { address: string; token: string | undefined } | undefined
    let outstandingOrigin: string | undefined
    const network = connection ? runtimeNetworkSignal() : undefined
    const currentNetwork = () => !network?.aborted
    const read =
      method.toUpperCase() === 'GET' ||
      (method.toUpperCase() === 'POST' && postReadPaths.has(target.pathname))
    const needsCurrentResponse = read || target.pathname === '/api/sync/ticket'
    const operationTimeoutMs = timeoutMs ?? runtimeRequestTimeout(path, input)
    const mayNegotiatePeer = isPeerAddress(address) || !!connection?.internet
    const resolutionTimeoutMs = mayNegotiatePeer
      ? Math.max(operationTimeoutMs, 35000)
      : operationTimeoutMs
    const timeoutFailure = () => {
      if (connection && network && outstandingOrigin)
        refreshTimedOutRuntimeRoute(connection, options?.route, outstandingOrigin, network)
      return Effect.fail(
        new RuntimeRequestError({
          kind: 'timeout',
          message: `The runtime at ${target.host} took too long to respond. Check its connection before retrying.`,
        }),
      )
    }
    return yield* Effect.scoped(
      Effect.gen(function* () {
        if (!currentNetwork()) return yield* Effect.fail(new RuntimeNetworkChangedError())
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (controller, exit) =>
            Effect.sync(() => {
              if (Exit.hasInterrupts(exit)) controller.abort()
            }),
        )
        const signal =
          network && needsCurrentResponse
            ? AbortSignal.any([controller.signal, network])
            : controller.signal
        const resolveEndpoint: Effect.Effect<
          string | { address: string; token: string | undefined },
          RuntimeRequestError
        > =
          mutationEndpoint !== undefined
            ? Effect.succeed(mutationEndpoint)
            : connection && target.origin === new URL(connection.address).origin
              ? Effect.tryPromise({
                  try: () => resolveRuntimeEndpoint(connection, signal, options?.route),
                  catch: (cause) =>
                    !currentNetwork()
                      ? new RuntimeNetworkChangedError()
                      : new RuntimeRequestError({
                          kind: 'connection',
                          message:
                            cause instanceof Error
                              ? cause.message
                              : 'Cannot resolve runtime address.',
                          cause,
                        }),
                })
              : isPeerAddress(target.origin)
                ? Effect.tryPromise({
                    try: () => resolvePeerTransport(target.origin, undefined, signal),
                    catch: (cause) =>
                      new RuntimeRequestError({
                        kind: 'connection',
                        message: cause instanceof Error ? cause.message : PEER_CONNECTION_ERROR,
                        cause,
                      }),
                  })
                : Effect.succeed(target.origin)
        const endpoint = yield* mayNegotiatePeer
          ? resolveEndpoint.pipe(
              Effect.timeoutOrElse({
                duration: resolutionTimeoutMs,
                orElse: () => {
                  controller.abort()
                  return timeoutFailure()
                },
              }),
            )
          : resolveEndpoint
        const resolved = typeof endpoint === 'string' ? endpoint : endpoint.address
        const token = typeof endpoint === 'string' ? connection?.token : endpoint.token
        if (options?.receiptToken !== undefined && options.receiptToken !== token)
          return yield* Effect.fail(
            new RuntimeRequestError({
              kind: 'request',
              message: 'Reconnect with the original computer credential to check this receipt.',
            }),
          )
        if ((options?.mutationId || options?.beforeMutation) && !mutationEndpoint) {
          if (options.beforeMutation) yield* options.beforeMutation(token)
          mutationEndpoint = { address: resolved, token }
        }
        const conditional =
          connection &&
          method === 'GET' &&
          target.pathname === '/api/snapshot' &&
          input === undefined
            ? snapshotResponseCache(target.origin, token ?? '', target.pathname + target.search)
            : undefined
        const transportTarget = new URL(resolved)
        transportTarget.pathname = target.pathname
        transportTarget.search = target.search
        const connectionError = (cause: unknown, message: string) => {
          if (!currentNetwork()) return new RuntimeNetworkChangedError()
          // Cancellation is local to this operation. A late failure must not evict
          // a healthier route selected by another request in the meantime.
          if (!controller.signal.aborted) {
            outstandingOrigin = undefined
            if (connection)
              invalidateRuntimeRoute(connection, options?.route, transportTarget.origin)
          }
          return new RuntimeRequestError({ kind: 'connection', cause, message })
        }
        const send = (tag?: string) =>
          Effect.tryPromise({
            try: () => {
              if (!currentNetwork()) return Promise.reject(new RuntimeNetworkChangedError())
              if (typeof endpoint !== 'string' || mutationEndpoint)
                outstandingOrigin = transportTarget.origin
              return fetch(transportTarget, {
                redirect: 'error',
                method,
                headers: {
                  'Content-Type': 'application/json',
                  ...(options?.mutationId ? { 'X-Dovo-Mutation-Id': options.mutationId } : {}),
                  ...(connection ? { Authorization: `Bearer ${token}` } : {}),
                  ...(tag ? { 'If-None-Match': tag } : {}),
                },
                ...(conditional ? { cache: 'no-store' as const } : {}),
                ...(body === undefined ? {} : { body }),
                signal,
              })
            },
            catch: (cause) =>
              connectionError(
                cause,
                isPeerAddress(target.origin)
                  ? PEER_CONNECTION_ERROR
                  : `Cannot reach ${target.host}. Check that its runtime is running and both devices are on the same Wi-Fi or VPN.`,
              ),
          })
        const executeHttp = Effect.gen(function* () {
          let response = yield* send(conditional?.tag)
          if (needsCurrentResponse && !currentNetwork())
            return yield* Effect.fail(new RuntimeNetworkChangedError())
          if (response.status === 304) {
            outstandingOrigin = undefined
            if (!conditional)
              return yield* Effect.fail(
                new RuntimeRequestError({
                  kind: 'response',
                  message: 'Runtime returned an unexpected unchanged response.',
                }),
              )
            const cached = conditional.value() ?? conditional.body()
            if (cached !== undefined) {
              const parsed = yield* decodeResponse(
                typeof cached === 'string' ? yield* parseJson(cached) : cached,
              )
              if (parsed !== null && typeof parsed === 'object') conditional.refresh(parsed)
              rememberSnapshotTag(parsed, conditional.tag)
              rememberResponseTime(parsed, response)
              return parsed
            }
            // Recover an evicted cache with one unconditional read; mutations are never retried.
            response = yield* send()
            if (response.status === 304) {
              outstandingOrigin = undefined
              return yield* Effect.fail(
                new RuntimeRequestError({
                  kind: 'response',
                  message:
                    'Runtime returned an unchanged snapshot without a cached response. Reconnect and retry.',
                }),
              )
            }
          }
          if (
            response.status === 502 &&
            method === 'POST' &&
            options?.route === 'stream' &&
            target.pathname === '/api/sync/ticket' &&
            connection &&
            typeof endpoint !== 'string' &&
            !controller.signal.aborted &&
            runtimeTransportAddress(connection, 'stream') === transportTarget.origin
          )
            failRuntimeStreamingRoute(connection, transportTarget.origin)
          if (response.status === 401 || response.status === 403) conditional?.remove()
          const text = yield* Effect.tryPromise({
            try: () =>
              response.ok &&
              options?.onAnswerPreview &&
              response.headers.get('content-type') === 'application/x-ndjson'
                ? readPreviews(response, options.onAnswerPreview)
                : response.text(),
            catch: (cause) =>
              connectionError(cause, 'Connection lost while reading runtime response.'),
          })
          outstandingOrigin = undefined
          if (needsCurrentResponse && !currentNetwork())
            return yield* Effect.fail(new RuntimeNetworkChangedError())
          if (!response.ok) {
            // Gateways and a stopping runtime answer with plain text, not a JSON error body.
            const value = yield* Effect.orElseSucceed(parseJson(text), () => undefined)
            const error = decodeResult(
              Schema.Struct({
                error: Schema.String,
                mutationRejected: Schema.optional(Schema.Literal(true)),
                mutationRetired: Schema.optional(Schema.Literal(true)),
                blockingTaskId: Schema.optional(Schema.String),
                issues: Schema.optional(
                  Schema.Array(
                    Schema.Struct({
                      path: Schema.String,
                      code: Schema.String,
                      message: Schema.String,
                    }),
                  ),
                ),
              }),
              value,
            )
            return yield* Effect.fail(
              new RuntimeRequestError({
                kind: 'response',
                issues: error.success ? error.data.issues : undefined,
                blockingTaskId: error.success ? error.data.blockingTaskId : undefined,
                mutationRejected: error.success ? error.data.mutationRejected : undefined,
                mutationRetired: error.success ? error.data.mutationRetired : undefined,
                status: response.status,
                message: error.success
                  ? error.data.error
                  : `Runtime request failed (${response.status})`,
              }),
            )
          }
          const parsed = yield* decodeResponse(yield* parseJson(text))
          if (parsed !== null && typeof parsed === 'object')
            responseAddresses.set(parsed, transportTarget.origin)
          rememberResponseTime(parsed, response)
          if (conditional) {
            conditional.save(
              response.headers.get('etag'),
              text,
              parsed !== null && typeof parsed === 'object' ? parsed : undefined,
            )
            rememberSnapshotTag(parsed, response.headers.get('etag'))
          }
          return parsed
        })
        return yield* mayNegotiatePeer
          ? executeHttp.pipe(
              Effect.timeoutOrElse({
                duration: operationTimeoutMs,
                orElse: () => {
                  controller.abort()
                  return timeoutFailure()
                },
              }),
            )
          : executeHttp
      }),
    ).pipe(
      (request) =>
        read || !!options?.mutationId || idempotentPaths.has(path)
          ? Effect.retry(request, readRetry)
          : request,
      Effect.timeoutOrElse({
        duration: mayNegotiatePeer ? resolutionTimeoutMs + operationTimeoutMs : operationTimeoutMs,
        orElse: timeoutFailure,
      }),
    )
  })
}

/** Resolve the active transport URL, origin, and bearer token for a streaming upload request. */
export async function resolveRuntimeUploadEndpoint(
  connection: RuntimeConnection,
  path: string,
  signal?: AbortSignal,
): Promise<{ url: string; token: string | undefined; origin: string }> {
  const target = runtimeUrl(connection.address, path)
  const controller = new AbortController()
  const network = runtimeNetworkSignal()
  const onAbort = () => controller.abort()
  if (signal?.aborted) throw new Error('Upload cancelled.')
  if (network.aborted) controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  network.addEventListener('abort', onAbort, { once: true })
  try {
    const resolved = await resolveRuntimeEndpoint(connection, controller.signal)
    const transportTarget = new URL(resolved.address)
    transportTarget.pathname = target.pathname
    transportTarget.search = target.search
    return {
      url: transportTarget.toString(),
      token: resolved.token,
      origin: transportTarget.origin,
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    network.removeEventListener('abort', onAbort)
  }
}

/** Promise boundary for framework callbacks and clients outside the Effect runtime. */
export async function runtimeRequest<T extends Schema.Codec<unknown, unknown>>(
  connection: RuntimeConnection | null,
  address: string,
  path: string,
  input: unknown,
  schema: T,
  method = 'POST',
  timeoutMs?: number,
  signal?: AbortSignal,
  options?: RuntimeRequestOptions,
): Promise<T['Type']> {
  const result = await Effect.runPromise(
    Effect.result(
      runtimeRequestEffect(connection, address, path, input, schema, method, timeoutMs, options),
    ),
    { signal },
  )
  if (Result.isFailure(result)) throw result.failure
  return result.success
}
