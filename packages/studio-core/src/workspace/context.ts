import { createContext, useContext, type Dispatch, type SetStateAction } from 'react'
import type { Effect, Schema } from 'effect'
import type {
  PairingProof,
  RuntimeConnection,
  WorkspacePatchResult,
  Task,
  PendingMessage,
  RuntimeSnapshot,
  RuntimeProfile,
  RuntimeRegistry,
  RuntimeOverview,
  RuntimeReadCache,
  RuntimeMutationStatus,
} from '@dovo/protocol'
import type { TaskPreviewChanges } from './task-previews'
import type { Workspace } from './schema'
import type { WorkspaceConflict } from '../runtime/workspace-conflicts'

export type WorkspaceRequest = <T extends Schema.Codec<unknown, unknown>>(
  path: string,
  input: unknown,
  schema: T,
  method?: 'GET' | 'POST' | 'PATCH',
  options?: { signal?: AbortSignal },
) => Promise<T['Type']>
export type WorkspaceRequestEffect = <T extends Schema.Codec<unknown, unknown>>(
  path: string,
  input: unknown,
  schema: T,
  method?: 'GET' | 'POST' | 'PATCH',
) => Effect.Effect<T['Type'], Error>
export type WorkspaceContextValue = {
  previewTask: <A extends WorkspacePatchResult>(
    connection: RuntimeConnection,
    taskId: string,
    changes: TaskPreviewChanges,
    action: () => Promise<A>,
  ) => Promise<A>

  workspace: Workspace
  setWorkspace: Dispatch<SetStateAction<Workspace>>
  ready: boolean
  /** Cached work can render while startup finishes restoring the selected connection. */
  restoringConnection?: boolean
  storageError: string | null
  connection: RuntimeConnection | null
  snapshot: RuntimeSnapshot | null
  connected: boolean
  syncError: string | null
  connect: (
    connection: RuntimeConnection,
    proof?: PairingProof,
    replaceId?: string,
  ) => Promise<void>
  cancelPairing: (address: string, proof: PairingProof) => Promise<void>
  disconnect: () => Promise<void>
  request: WorkspaceRequest
  requestEffect: WorkspaceRequestEffect
  flush: (taskId?: string) => Promise<void>
  runtimeRegistry: RuntimeRegistry
  activeRuntimeId: string | null
  localRuntimeId: string | null
  runtimes: RuntimeOverview[]
  switchRuntime: (id: string) => Promise<void>
  forgetRuntime: (id: string) => Promise<boolean>
  refreshRuntimes: () => Promise<void>
  refreshRuntime: (profile: RuntimeProfile) => Promise<void>
  retrySync: () => Promise<void>
  discardAndReload: () => Promise<void>
  syncConflicts: WorkspaceConflict[]
  resolveSyncConflict: (conflict: WorkspaceConflict, choice: 'local' | 'host') => Promise<void>
  pendingMessages: (task: Task, connection?: RuntimeConnection) => PendingMessage[]
  mutationStatus: (profile: RuntimeProfile) => RuntimeMutationStatus
  retryMutations: (
    profile: RuntimeProfile,
    confirmRenewalReplay?: boolean,
    actionId?: string,
  ) => Promise<void>
  discardMutations: (profile: RuntimeProfile, actionId?: string) => Promise<void>
  pendingSync: boolean
  readCache: RuntimeReadCache | null
  readRuntime: <T extends Schema.Codec<unknown, unknown>>(
    profile: RuntimeProfile,
    path: string,
    input: unknown,
    schema: T,
    method?: 'GET' | 'POST' | 'PATCH',
  ) => Promise<T['Type']>
  readRuntimeEffect: <T extends Schema.Codec<unknown, unknown>>(
    profile: RuntimeProfile,
    path: string,
    input: unknown,
    schema: T,
    method?: 'GET' | 'POST' | 'PATCH',
  ) => Effect.Effect<T['Type'], Error>
  runtimeReadCache: (profile: RuntimeProfile) => RuntimeReadCache
}
export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function useOptionalWorkspace() {
  return useContext(WorkspaceContext)
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error('WorkspaceProvider is required')
  return value
}
