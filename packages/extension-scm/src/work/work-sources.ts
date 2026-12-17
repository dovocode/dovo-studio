import { runtimeComputerName } from '@dovo/protocol'
import { useCallback, useMemo } from 'react'
import {
  useRepositorySources,
  type WorkspaceContextValue,
  type RepositorySource,
  type JiraSource,
  type RuntimeProfile,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
export type WorkSource = Omit<RepositorySource, 'repository'> & {
  name: string
  repository?: RepositorySource['repository']
  jira?: JiraSource
  projectLinks?: Record<string, string>
  input:
    | {
        repositoryId: string
      }
    | {
        jiraSourceId: string
      }
}
export const jiraSourceKey = (runtimeId: string, sourceId: string) =>
  JSON.stringify([runtimeId, 'jira', sourceId])
export { workRemoteKey, matchesWorkSource } from './work-source-identity'
import { workRemoteKey } from './work-source-identity'
import { useSourceReaders } from '../connections/source-readers'

/** Issue trackers and code repositories have separate identities and lifecycles.
 * Deduplicated lists keep their original computer, including while it is offline. */
export function useIssueSources(includeJira: boolean, deduplicate = true): WorkSource[] {
  const allRepositories = useRepositorySources()
  const { descriptors, activeRuntimeId, readRuntime, readRuntimeEffect, runtimeReadCache } =
    useSelectedWorkspace(
      useCallback(
        (store: WorkspaceContextValue) => {
          const {
            workspace,
            activeRuntimeId,
            connected,
            runtimes,
            readRuntime,
            readRuntimeEffect,
            runtimeReadCache,
          } = store
          const descriptors = JSON.stringify(
            includeJira
              ? runtimes.flatMap((entry) => {
                  const active = entry.profile.id === activeRuntimeId
                  const saved = active ? workspace : entry.snapshot?.workspace
                  const sources = saved?.jiraSources ?? []
                  const runtimeName = runtimeComputerName(entry)
                  return sources.map((jira) => ({
                    profile: entry.profile,
                    serverId: entry.snapshot?.runtimeId,
                    jira,
                    projectLinks: Object.fromEntries(
                      (saved?.jiraIssueLinks ?? [])
                        .filter((link) => link.sourceId === jira.id)
                        .flatMap((link) => {
                          const repository = saved?.repositories.find(
                            (item) => item.id === link.repositoryId,
                          )
                          return repository ? [[link.issueId, repository.name]] : []
                        }),
                    ),
                    runtimeName,
                    connected: active ? connected : entry.connected,
                  }))
                })
              : [],
          )
          return { descriptors, activeRuntimeId, readRuntime, readRuntimeEffect, runtimeReadCache }
        },
        [includeJira],
      ),
    )
  const sources = useMemo((): WorkSource[] => {
    const jira: {
      profile: RuntimeProfile
      serverId?: string
      jira: JiraSource
      projectLinks: Record<string, string>
      runtimeName: string
      connected: boolean
    }[] = JSON.parse(descriptors)
    return [
      ...allRepositories.map((source) => ({
        ...source,
        name: source.repository.name,
        input: {
          repositoryId: source.repository.id,
        },
      })),
      ...jira.map(({ profile, serverId, jira, projectLinks, runtimeName, connected }) => ({
        key: jiraSourceKey(profile.id, jira.id),
        runtimeId: profile.id,
        serverId,
        runtimeName,
        profile,
        jira,
        projectLinks,
        name: jira.name || `Jira · ${jira.project}`,
        connected,
        input: {
          jiraSourceId: jira.id,
        },
        scope: JSON.stringify([
          profile.id,
          profile.connection.address,
          profile.connection.token,
          jira.id,
          jira.site,
          jira.project,
        ]),
        readCache: runtimeReadCache(profile),
        requestEffect: <T extends Parameters<typeof readRuntimeEffect>[3]>(
          path: string,
          input: unknown,
          schema: T,
        ) => readRuntimeEffect(profile, path, input, schema),
        request: <T extends Parameters<typeof readRuntime>[3]>(
          path: string,
          input: unknown,
          schema: T,
        ) => readRuntime(profile, path, input, schema),
      })),
    ]
  }, [
    descriptors,
    allRepositories,
    activeRuntimeId,
    readRuntime,
    readRuntimeEffect,
    runtimeReadCache,
  ])
  const readers = useSourceReaders(
    sources,
    `issue-sources:${includeJira}`,
    workRemoteKey,
    deduplicate,
  )
  return deduplicate ? readers.sources : sources
}
