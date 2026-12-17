import { useCallback, useMemo, useRef } from 'react'
import { Schema } from 'effect'
import {
  forgeSourceIdentitySchema,
  RuntimeRequestError,
  type ForgeSourceIdentity,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'

/** Forms and embedded queries stay on their scoped computer and pin the verified
 * account across all pages. Identity discovery itself is a safe read. */
export function useVerifiedRead(target: {
  repositoryId?: string
  jiraSourceId?: string
  connectionId?: string
}) {
  const selectVerifiedWorkspace = useCallback(
    (store: Parameters<Parameters<typeof useSelectedWorkspace>[0]>[0]) => {
      const repository = store.workspace.repositories.find(
        (entry) => entry.id === target.repositoryId,
      )
      const jira = store.workspace.jiraSources?.find((entry) => entry.id === target.jiraSourceId)
      return {
        request: store.request,
        scope: JSON.stringify([
          store.activeRuntimeId,
          store.connection ? [store.connection.address, store.connection.token] : null,
          target.repositoryId,
          target.jiraSourceId,
          target.connectionId,
          repository?.forge,
          jira ? [jira.id, jira.site, jira.project] : undefined,
        ]),
      }
    },
    [target.repositoryId, target.jiraSourceId, target.connectionId],
  )
  const { request, scope } = useSelectedWorkspace(selectVerifiedWorkspace)
  const pin = useRef<{ scope: string; lookup?: Promise<ForgeSourceIdentity | undefined> }>({
    scope,
  })
  if (pin.current.scope !== scope) pin.current = { scope }
  return useMemo(() => {
    // One lookup pins the account for this scope; concurrent first reads share it. The runtime
    // checks the pinned account on every later read, so those need no lookup of their own.
    // Transport callbacks may change without a source change (for example a computer rename).
    // Keep the pin while using the latest callback for the actual read.
    const pinned = pin.current
    const discover = () =>
      request('/api/scm/source/identity', target, forgeSourceIdentitySchema).catch(
        (error: unknown) => {
          if (error instanceof RuntimeRequestError && [404, 405].includes(error.status ?? 0))
            return undefined
          throw error
        },
      )
    return async <T extends Schema.Codec<unknown, unknown>>(
      path: string,
      input: Record<string, unknown>,
      schema: T,
    ): Promise<T['Type']> => {
      const lookup = (pinned.lookup ??= discover().then(
        (identity) => {
          // Older runtimes have no identity discovery; ask again so an upgrade is noticed.
          if (!identity) pinned.lookup = undefined
          return identity
        },
        (error: unknown) => {
          pinned.lookup = undefined
          throw error
        },
      ))
      const identity = await lookup
      return request(
        path,
        {
          ...input,
          expectedReaderIdentity: identity?.readerIdentity,
          expectedDestination: identity?.destination,
        },
        schema,
      )
    }
  }, [scope, request])
}
