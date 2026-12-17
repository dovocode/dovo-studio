import { runtimeComputerName, runtimeResourceKey } from '@dovo/protocol'
import { useMemo } from 'react'
import type { Repository, RuntimeProfile } from '@dovo/protocol'
import * as workspaceProvider from './provider'
import type { WorkspaceContextValue } from './context'
import { isActiveRuntime } from '../runtime/ownership'
export const repositorySourceKey = runtimeResourceKey

function optionalExport<K extends keyof typeof workspaceProvider>(
  key: K,
): (typeof workspaceProvider)[K] | undefined {
  return key in workspaceProvider ? workspaceProvider[key] : undefined
}

const rawSelector = optionalExport('useWorkspaceSelector')
const workspaceSelector = typeof rawSelector === 'function' ? rawSelector : undefined

const rawFieldsEqual = optionalExport('sameWorkspaceFields')
const workspaceFieldsEqual = typeof rawFieldsEqual === 'function' ? rawFieldsEqual : Object.is

function selectRepositorySources(store: WorkspaceContextValue) {
  const {
    workspace,
    activeRuntimeId,
    connection,
    connected,
    runtimes,
    readRuntime,
    readRuntimeEffect,
    runtimeReadCache,
  } = store
  const descriptors = JSON.stringify(
    runtimes.flatMap((entry) => {
      const active = isActiveRuntime(entry.profile, activeRuntimeId, connection)
      const repositories = active
        ? workspace.repositories
        : (entry.snapshot?.workspace.repositories ?? [])
      const runtimeName = runtimeComputerName(entry)
      return repositories
        .filter((repository) => !repository.kind)
        .map((repository) => ({
          profile: entry.profile,
          serverId: entry.snapshot?.runtimeId,
          repository,
          runtimeName,
          connected: active ? connected : entry.connected,
        }))
    }),
  )
  return { descriptors, readRuntime, readRuntimeEffect, runtimeReadCache }
}

export function useRepositorySources() {
  const { descriptors, readRuntime, readRuntimeEffect, runtimeReadCache } = workspaceSelector
    ? workspaceSelector(selectRepositorySources, workspaceFieldsEqual)
    : selectRepositorySources(workspaceProvider.useWorkspace())
  return useMemo(() => {
    const sources: {
      profile: RuntimeProfile
      serverId?: string
      repository: Repository
      runtimeName: string
      connected: boolean
    }[] = JSON.parse(descriptors)
    return sources.map(({ profile, serverId, repository, runtimeName, connected }) => ({
      key: repositorySourceKey(profile.id, repository.id),
      runtimeId: profile.id,
      ...(serverId ? { serverId } : {}),
      runtimeName,
      profile,
      repository,
      connected,
      scope: JSON.stringify([
        profile.id,
        profile.connection.address,
        profile.connection.token,
        repository.id,
        repository.path,
        repository.gitIdentity,
        repository.pullIdentity,
        repository.forge,
        repository.jira,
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
    }))
  }, [descriptors, readRuntime, readRuntimeEffect, runtimeReadCache])
}
export type RepositorySource = ReturnType<typeof useRepositorySources>[number]
