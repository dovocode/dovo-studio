import { jiraReader } from '@dovo/studio-core/jira-reads'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Effect } from 'effect'
import { runClientEffect, startPolling } from '@dovo/client-runtime'
import {
  forgeSourceIdentitySchema,
  RuntimeRequestError,
  type ForgeSourceIdentity,
  type RuntimeProfile,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { integrationDraftKey } from '../runtime/state/detail-drafts'
import { mobileReaders } from './verified-reader'

type SourceInput = { repositoryId?: string; jiraSourceId?: string; connectionId?: string }

const inFlightDiscoveries = new WeakMap<
  Runtime['readEffect'],
  Map<string, Promise<ForgeSourceIdentity | undefined>>
>()

export function discoverReader(read: Runtime['readEffect'], key: string, input: SourceInput) {
  return Effect.tryPromise({
    try: () => {
      let perReader = inFlightDiscoveries.get(read)
      if (!perReader) {
        perReader = new Map()
        inFlightDiscoveries.set(read, perReader)
      }
      const flightKey = `${key}\0${input.repositoryId ?? ''}\0${input.jiraSourceId ?? ''}\0${input.connectionId ?? ''}`
      const existing = perReader.get(flightKey)
      if (existing) return existing
      const promise = runClientEffect(
        read('/api/scm/source/identity', input, forgeSourceIdentitySchema).pipe(
          Effect.flatMap((identity) =>
            Effect.try({
              try: () => mobileReaders.remember(key, identity),
              catch: (error) => (error instanceof Error ? error : new Error(String(error))),
            }),
          ),
          Effect.catch((error) =>
            // Legacy runtimes remain readable, but missing identity never authorizes failover.
            error instanceof RuntimeRequestError &&
            (error.status === 501 ||
              (error.status === 404 && error.message === 'Endpoint not found')) &&
            !mobileReaders.identity(key)
              ? Effect.succeed(undefined)
              : Effect.sync(() => mobileReaders.unavailable(key)).pipe(
                  Effect.andThen(Effect.fail(error)),
                ),
          ),
        ),
      ).finally(() => {
        if (perReader.get(flightKey) === promise) perReader.delete(flightKey)
      })
      perReader.set(flightKey, promise)
      return promise
    },
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })
}

export function verifiedSourceRead(
  read: Runtime['readEffect'],
  key: string,
  input: SourceInput,
  expectedReaderIdentity?: string,
  cacheOwner?: object,
): Runtime['readEffect'] {
  return (path, body, schema, method) =>
    Effect.gen(function* () {
      const identity = yield* discoverReader(read, key, input)
      if (expectedReaderIdentity && identity?.readerIdentity !== expectedReaderIdentity)
        return yield* Effect.fail(
          new Error('The original account is unavailable. Connect its runtime to continue.'),
        )
      return yield* jiraReader(cacheOwner ?? read, key, (path, body, schema) =>
        read(path, body, schema, method),
      )(
        path,
        {
          ...(typeof body === 'object' && body !== null ? body : {}),
          ...(identity
            ? {
                expectedReaderIdentity: identity.readerIdentity,
                expectedDestination: identity.destination,
              }
            : {}),
        },
        schema,
      )
    })
}

/** Reads are pinned to their original runtime, configured binding and verified account. */
export function useSourceReader(
  repositoryId?: string,
  jiraSourceId?: string,
  connectionId?: string,
) {
  const { read, key, readCache } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      read: runtime.readEffect,
      key: integrationDraftKey(
        runtime.connection,
        runtime.snapshot,
        repositoryId,
        jiraSourceId,
        connectionId,
      ),
      readCache: runtime.readCache,
    }),
    sameRuntimeSlice,
  )
  const [state, setState] = useState(() => ({
    key,
    identity: mobileReaders.identity(key),
    ready: false,
  }))
  const readEffect = useCallback<Runtime['readEffect']>(
    (path, body, schema, method) =>
      verifiedSourceRead(
        read,
        key,
        { repositoryId, jiraSourceId, connectionId },
        undefined,
        readCache ?? read,
      )(path, body, schema, method).pipe(
        Effect.tap(() =>
          Effect.sync(() => setState({ key, identity: mobileReaders.identity(key), ready: true })),
        ),
      ),
    [read, key, repositoryId, jiraSourceId, connectionId, readCache],
  )
  return {
    scope: key,
    readEffect,
    acceptCurrentAccount: () => {
      mobileReaders.acceptAccount(key)
      setState({ key, identity: undefined, ready: false })
    },
    read: useCallback<Runtime['read']>(
      (...args) => runClientEffect(readEffect(...args)),
      [readEffect],
    ),
    identity: state.key === key ? state.identity : mobileReaders.identity(key),
    ready: state.key === key && state.ready,
  }
}

export type ReaderSource = {
  key: string
  profile: RuntimeProfile
  connected: boolean
}

/** Discover alternates before selection; successful ownership survives list remounts. */
export function useSourceIdentities<T extends ReaderSource>(
  sources: readonly T[],
  contentIdentity: (source: T) => string,
  sourceInput: (source: T) => SourceInput,
  enabled: boolean,
  options?: { revision?: number; cacheKey?: (source: T) => string },
) {
  const { readRuntimeEffect, cacheForRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      readRuntimeEffect: runtime.readRuntimeEffect,
      cacheForRuntime: runtime.cacheForRuntime,
    }),
    sameRuntimeSlice,
  )
  const [, revise] = useState(0)
  const sourceRef = useRef(sources)
  sourceRef.current = sources
  const identity = JSON.stringify(
    sources.map((source) => [contentIdentity(source), source.connected]),
  )
  const cacheKeys = JSON.stringify(sources.map((source) => options?.cacheKey?.(source)))
  useEffect(() => {
    let stopped = false
    if (!enabled) return
    const polling = startPolling(
      Effect.forEach(
        sourceRef.current,
        (source) => {
          const key = contentIdentity(source)
          const cacheKey = options?.cacheKey?.(source)
          if (!source.connected) {
            if (!cacheKey || mobileReaders.identity(key)) return Effect.void
            return cacheForRuntime(source.profile)
              .readEffect(cacheKey, forgeSourceIdentitySchema)
              .pipe(
                Effect.tap((saved) =>
                  Effect.sync(() => {
                    // A saved identity constrains offline rows; live reads still verify it again.
                    if (saved && !stopped && !mobileReaders.identity(key))
                      mobileReaders.remember(key, saved.value)
                  }),
                ),
                Effect.catch(() =>
                  Effect.logWarning('Could not read the saved integration identity'),
                ),
              )
          }
          return discoverReader(
            (path, body, schema, method) =>
              readRuntimeEffect(source.profile, path, body, schema, method),
            key,
            sourceInput(source),
          ).pipe(
            Effect.tap((identity) =>
              identity && cacheKey
                ? cacheForRuntime(source.profile)
                    .writeEffect(cacheKey, identity)
                    .pipe(
                      Effect.catch(() =>
                        Effect.logWarning('Could not save the verified integration identity'),
                      ),
                    )
                : Effect.void,
            ),
            Effect.catch(() => Effect.void),
          )
        },
        { concurrency: 3, discard: true },
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (!stopped) revise((value) => value + 1)
          }),
        ),
      ),
      {
        interval: 30000,
        onError: () => {},
      },
    )
    return () => {
      stopped = true
      void polling.stop()
    }
  }, [identity, enabled, readRuntimeEffect, cacheForRuntime, cacheKeys, options?.revision])
  return sources.map((source) => ({
    ...source,
    readerIdentity: mobileReaders.candidateIdentity(contentIdentity(source)),
  }))
}
